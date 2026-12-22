(function () {
  'use strict';

  const MONTHS = [
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december'
  ];
  const QUARTERS = ['q1', 'q2', 'q3', 'q4'];
  // Mirrors DataUtils.TEAM_COLORS in js/html-utils.js (merged from utils.js;
  // not loaded on journal pages) so NFL embeds use the same team colors as the Numbers cards.
  const TEAM_COLORS = {
    'ARI': '#97233F', 'ATL': '#A71930', 'BAL': '#241773', 'BUF': '#00338D',
    'CAR': '#0085CA', 'CHI': '#0B162A', 'CIN': '#FB4F14', 'CLE': '#311D00',
    'DAL': '#003594', 'DEN': '#FB4F14', 'DET': '#0076B6', 'GB': '#203731',
    'HOU': '#03202F', 'IND': '#002C5F', 'JAX': '#006778', 'KC': '#E31837',
    'LAC': '#0080C6', 'LAR': '#003594', 'LA': '#003594', 'LV': '#000000', 'MIA': '#008E97',
    'MIN': '#4F2683', 'NE': '#002244', 'NO': '#D3BC8D', 'NYG': '#0B2265',
    'NYJ': '#125740', 'PHI': '#004C54', 'PIT': '#FFB612', 'SEA': '#002244',
    'SF': '#AA0000', 'TB': '#D50A0A', 'TEN': '#4B925E', 'WAS': '#5A1414'
  };
  let financialDataPromise;
  let chartLibraryPromise;

  function loadFinancialData() {
    if (!financialDataPromise) {
      // Prefer the shared data service (caching/dedup); fall back to raw
      // fetch on pages that don't load js/services.js (e.g. article.html).
      const fetchJson = (path) => (window.Services && Services.dataService)
        ? Services.dataService.fetchJSON(path)
        : fetch(path).then(response => {
            if (!response.ok) throw new Error(`Financial data request failed: ${response.status}`);
            return response.json();
          });
      financialDataPromise = Promise.all([
        fetchJson('/json/financials-data.json'),
        fetchJson('/json/financials-prediction-markets.json')
      ]).then(([data, predData]) => {
        if (predData && predData.indices) {
          data.indices = data.indices.concat(predData.indices);
        }
        return data;
      });
    }
    return financialDataPromise;
  }

   function loadScript(src, integrity) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.crossOrigin = 'anonymous';
      // SRI fingerprint: if the CDN ever serves different bytes than the
      // pinned version below, the browser refuses to execute the script.
      if (integrity) script.integrity = integrity;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(script);
    });
  }

  function loadChartLibrary() {
    if (typeof window.Chart !== 'undefined' && typeof window.Chart.controllers !== 'undefined' && window.Chart.controllers.treemap) return Promise.resolve();
    if (!chartLibraryPromise) {
      chartLibraryPromise = (async () => {
        const chartSrc = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js';
        const treemapSrc = 'https://cdn.jsdelivr.net/npm/chartjs-chart-treemap@2.3.1/dist/chartjs-chart-treemap.min.js';
        const chartIntegrity = 'sha384-9nhczxUqK87bcKHh20fSQcTGD4qq5GhayNYSYWqwBkINBhOfQLg/P5HG5lF1urn4';
        const treemapIntegrity = 'sha384-2iT6D7wyb5HstzKoC271/lYvvVhEpI0dyfsa2DVm2Hme4y8BhFIT/HpobnLcCgDf';

        if (typeof window.Chart === 'undefined') {
          // Preload treemap while Chart.js downloads; execute treemap only after Chart is ready.
          const preload = document.createElement('link');
          preload.rel = 'preload';
          preload.as = 'script';
          preload.href = treemapSrc;
          preload.crossOrigin = 'anonymous';
          document.head.appendChild(preload);
          await loadScript(chartSrc, chartIntegrity);
        }

        if (typeof window.Chart === 'undefined') {
          throw new Error('Chart.js loaded without exposing its Chart constructor');
        }
        if (!window.Chart.controllers || !window.Chart.controllers.treemap) {
          await loadScript(treemapSrc, treemapIntegrity);
        }
      })();
    }
    return chartLibraryPromise;
  }

  function numericValue(value) {
    if (value === null || value === undefined || value === '' || value === '—' || /^TBD/i.test(String(value))) {
      return null;
    }
    const number = Number(String(value).replace(/[$,%A-Za-z,\s]/g, ''));
    return Number.isFinite(number) ? number : null;
  }

  // Prediction-market odds are stored as plain numbers or "80¢" strings;
  // parseFloat after stripping non-numeric characters handles both.
  function oddsValue(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = parseFloat(String(value).replace(/[^0-9.-]/g, ''));
    return Number.isFinite(number) ? number : null;
  }

  function predictionLabel(key) {
    const labels = {
      rate_hold_odds: 'Hold',
      rate_hike_odds: 'Hike',
      rate_cut_odds: 'Cut',
      rate_cut_50_bps_odds: 'Cut 50 bps',
      rate_hike_50_bps_odds: 'Hike 50 bps'
    };
    return labels[key] || key.replace(/_win_odds$/, '');
  }

  // Prediction markets keep a date-keyed `probabilities` history
  // (e.g. { "2026-12-19": { "GB_win_odds": "90", ... } }) instead of the
  // monthly fields extractSeries reads, plus flat top-level *_odds fields.
  // Mirror the financials page (js/charts.js): one line per outcome key
  // over the sorted dates, falling back to the latest snapshot.
  function extractPredictionSeries(indicator) {
    const probabilities = indicator.probabilities;
    if (probabilities && typeof probabilities === 'object') {
      const entries = Object.entries(probabilities)
        .filter(([, value]) => value && typeof value === 'object')
        .sort(([a], [b]) => new Date(a) - new Date(b));
      if (entries.length > 1) {
        const keys = entries.some(([, value]) => value.rate_hold_odds !== undefined)
          ? ['rate_hold_odds', 'rate_hike_odds', 'rate_cut_odds']
              .filter(key => entries.some(([, value]) => value[key] !== undefined))
          : [...new Set(entries.flatMap(([, value]) => Object.keys(value)))];
        if (keys.length) {
          return {
            labels: entries.map(([date]) => {
              const parsed = new Date(`${date}T00:00:00Z`);
              return Number.isNaN(parsed.getTime())
                ? date
                : parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
            }),
            datasets: keys.map(key => ({
              label: predictionLabel(key),
              data: entries.map(([, value]) => oddsValue(value[key]))
            }))
          };
        }
      }
      if (entries.length) {
        const labels = [];
        const values = [];
        Object.entries(entries[entries.length - 1][1]).forEach(([key, value]) => {
          const number = oddsValue(value);
          if (number !== null) {
            labels.push(predictionLabel(key));
            values.push(number);
          }
        });
        if (labels.length) return { labels, values };
      }
    }

    const labels = [];
    const values = [];
    Object.keys(indicator)
      .filter(key => key.endsWith('_odds'))
      .forEach(key => {
        const number = oddsValue(indicator[key]);
        if (number !== null) {
          labels.push(predictionLabel(key));
          values.push(number);
        }
      });
    return labels.length ? { labels, values } : null;
  }

  function hexToRgba(hex, alpha) {
    const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex));
    if (!match) return `rgba(44, 95, 90, ${alpha})`;
    return `rgba(${parseInt(match[1], 16)}, ${parseInt(match[2], 16)}, ${parseInt(match[3], 16)}, ${alpha})`;
  }

  function getTileTextColor(hex) {
    const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(String(hex));
    if (!match) return '#ffffff';
    const channels = match.slice(1).map(value => parseInt(value, 16) / 255);
    const linear = channels.map(value =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
    );
    const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    return luminance > 0.17913 ? '#000000' : '#ffffff';
  }

  function extractSeries(indicator, range) {
    const fullRange = range === 'all';
    const years = Object.keys(indicator)
      .filter(key => /^\d{4}$/.test(key))
      .map(Number)
      .sort((a, b) => a - b);
    const isQuarterly = years.some(year =>
      QUARTERS.some(quarter => Object.prototype.hasOwnProperty.call(indicator[year] || {}, quarter))
    ) || QUARTERS.some(quarter => Object.prototype.hasOwnProperty.call(indicator, quarter));
    const labels = [];
    const values = [];

    if (indicator.bps_probabilities && typeof indicator.bps_probabilities === 'object') {
      Object.entries(indicator.bps_probabilities).forEach(([label, value]) => {
        const number = numericValue(value);
        if (number !== null) {
          labels.push(label);
          values.push(number);
        }
      });
    }

    if (!labels.length) {
      const predictionSeries = extractPredictionSeries(indicator);
      if (predictionSeries) return predictionSeries;
    }

    if (!labels.length && indicator.portfolio_links && typeof indicator.portfolio_links === 'object') {
      Object.keys(indicator.portfolio_links).forEach(name => {
        labels.push(name);
        values.push(1);
      });
    }

    if (labels.length) return { labels, values };

    years.forEach(year => {
      const yearData = indicator[year] || {};
      const yearIsQuarterly = QUARTERS.some(quarter => Object.prototype.hasOwnProperty.call(yearData, quarter));
      const periods = yearIsQuarterly ? QUARTERS : MONTHS;
      periods.forEach((period, index) => {
        const number = numericValue(yearData[period]);
        if (number === null) return;
        const label = yearIsQuarterly
          ? `${year} Q${index + 1}`
          : `${year} ${period.slice(0, 3)}`;
        labels.push(label);
        values.push(number);
      });
    });

    if (labels.length) {
      // Default matches the financials page 1Y range (last 12 data points);
      // `range="all"` opts into the full history.
      if (fullRange) return { labels, values };
      return {
        labels: labels.slice(-12),
        values: values.slice(-12)
      };
    }

    const periods = isQuarterly ? QUARTERS : MONTHS;
    periods.forEach((period, index) => {
      const number = numericValue(indicator[period]);
      if (number === null) return;
      labels.push(isQuarterly ? `Q${index + 1}` : period.slice(0, 3));
      values.push(number);
    });
    const pointsInOneYear = isQuarterly ? 4 : 12;
    if (fullRange) return { labels, values };
    return {
      labels: labels.slice(-pointsInOneYear),
      values: values.slice(-pointsInOneYear)
    };
  }

  function showError(container) {
    container.classList.add('is-error');
    const status = container.querySelector('.journal-chart-status');
    if (status) status.textContent = 'Chart unavailable';
  }

  // Resolve the data index under the pointer: either a bar (slice) or a
  // y-axis company-name tick label. Returns null when neither is hit.
  function hitTest(event, elements, chart) {
    if (elements && elements.length) return elements[0].index;
    const scale = chart.scales.y;
    const area = chart.chartArea;
    if (!scale || !area || event.x > area.left) return null;
    let bestIndex = null;
    let bestDist = Infinity;
    scale.ticks.forEach((tick, i) => {
      const dist = Math.abs(scale.getPixelForTick(i) - event.y);
      if (dist < bestDist) {
        bestDist = dist;
        bestIndex = i;
      }
    });
    return bestDist <= 12 ? bestIndex : null;
  }

  async function renderChart(container, indices) {
    const indicatorName = container.dataset.chartIndicator;
    const indicator = indices.find(item =>
      item.name.trim().toLowerCase() === indicatorName.trim().toLowerCase()
    );
    if (!indicator) { showError(container); return; }

    const { labels, values, datasets: seriesDatasets } = extractSeries(indicator, container.dataset.chartRange);
    if (!labels.length) { showError(container); return; }

    const canvas = container.querySelector('canvas');
    if (!canvas) throw new Error(`Chart canvas missing for "${indicatorName}"`);

    const chartType = container.dataset.chartType;
    const status = container.querySelector('.journal-chart-status');
    if ((chartType === 'pie' || chartType === 'doughnut') &&
        indicator.portfolio_links && indicator.portfolio_descriptions) {
      if (status) status.remove();
      renderPortfolioGrid(container, indicator, labels);
      return;
    }

    await loadChartLibrary();
    if (status) status.remove();

    if (seriesDatasets) {
      if (chartType === 'bar') {
        const snapshotLabels = seriesDatasets.map(dataset => dataset.label);
        const snapshotValues = seriesDatasets.map(dataset => {
          const latest = [...dataset.data].reverse().find(value => value !== null);
          return latest === undefined ? 0 : latest;
        });
        return renderBarChart(canvas, indicator, snapshotLabels, snapshotValues);
      }
      const palette = ['#2C5F5A', '#D4822A', '#3b82f6', '#ef4444', '#22c55e', '#8b5cf6'];
      const teamColors = window.DataUtils?.TEAM_COLORS || TEAM_COLORS;
      new window.Chart(canvas.getContext('2d'), {
        type: 'line',
        data: {
          labels,
          datasets: seriesDatasets.map((dataset, index) => ({
            label: dataset.label,
            data: dataset.data,
            borderColor: teamColors[dataset.label] || palette[index % palette.length],
            backgroundColor: teamColors[dataset.label] || palette[index % palette.length],
            borderWidth: 2,
            tension: 0.35,
            fill: false,
            pointBackgroundColor: teamColors[dataset.label] || palette[index % palette.length],
            pointBorderColor: '#fff',
            pointBorderWidth: 1.5,
            pointRadius: 2,
            pointHoverRadius: 5,
            spanGaps: true
          }))
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: { duration: 250 },
          plugins: {
            legend: { display: true, position: 'top', labels: { usePointStyle: true, pointStyle: 'circle', font: { size: 11 } } },
            tooltip: { mode: 'index', intersect: false }
          },
          scales: {
            x: { grid: { display: false }, ticks: { maxTicksLimit: 10, maxRotation: 0 } },
            y: { grid: { color: 'rgba(44, 95, 90, 0.1)' }, ticks: { maxTicksLimit: 5 } }
          },
          interaction: { mode: 'nearest', axis: 'x', intersect: false }
        }
      });
      return;
    }

    if (chartType === 'pie' || chartType === 'doughnut') {
      return renderTreemapChart(canvas, indicator, labels, values);
    }
    if (chartType === 'bar') {
      return renderBarChart(canvas, indicator, labels, values);
    }

    const color = indicator.color || '#2C5F5A';
    const datasets = values.some(v => v !== null)
      ? [{
          label: indicatorName,
          data: values,
          borderColor: color,
          backgroundColor: hexToRgba(color, 0.1),
          borderWidth: 2,
          tension: 0.35,
          fill: true,
          pointBackgroundColor: color,
          pointBorderColor: '#fff',
          pointBorderWidth: 1.5,
          pointRadius: 2,
          pointHoverRadius: 5,
          spanGaps: true
        }]
      : [];

    new window.Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels: labels,
        datasets
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 250 },
        plugins: {
          legend: { display: true, position: 'top', labels: { usePointStyle: true, pointStyle: 'circle', font: { size: 11 } } },
          tooltip: { mode: 'index', intersect: false }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { maxTicksLimit: 10, maxRotation: 0 }
          },
          y: {
            grid: { color: 'rgba(44, 95, 90, 0.1)' },
            ticks: { maxTicksLimit: 5 }
          }
        },
        interaction: { mode: 'nearest', axis: 'x', intersect: false }
      }
    });
  }

  function renderPortfolioGrid(container, indicator, labels) {
    const links = indicator.portfolio_links || {};
    const descriptions = indicator.portfolio_descriptions || {};
    const colors = indicator.portfolio_colors || {};
    const heading = document.createElement('h3');
    heading.className = 'portfolio-grid-heading';
    heading.textContent = indicator.name;

    const grid = document.createElement('div');
    grid.className = 'portfolio-grid';
    grid.setAttribute('role', 'list');
    grid.setAttribute('aria-label', `${indicator.name} companies`);

    labels.forEach(name => {
      const url = links[name];
      if (!url) throw new Error(`Missing portfolio website for "${name}"`);

      const tile = document.createElement('a');
      tile.className = 'portfolio-tile';
      tile.href = url;
      tile.target = '_blank';
      tile.rel = 'noopener noreferrer';
      const tileColor = colors[name] || '#2C5F5A';
      tile.style.setProperty('--portfolio-color', tileColor);
      tile.style.setProperty('--portfolio-text-color', getTileTextColor(tileColor));

      const title = document.createElement('span');
      title.className = 'portfolio-tile-name';
      title.textContent = name;

      const description = document.createElement('span');
      description.className = 'portfolio-tile-description';
      description.textContent = descriptions[name] || '';

      tile.append(title, description);
      grid.appendChild(tile);
    });

    container.classList.add('has-portfolio-grid');
    container.style.height = 'auto';
    container.style.minHeight = '0';
    container.removeAttribute('role');
    container.removeAttribute('aria-label');
    container.replaceChildren(heading, grid);
  }

  function renderTreemapChart(canvas, indicator, labels, values) {
    const portfolioColors = indicator.portfolio_colors || {};
    const backgroundColors = labels.map((_, i) => {
      const t = i / Math.max(labels.length - 1, 1);
      const hue = 195;
      const sat = 35 - Math.round(t * 20);
      const light = 30 + Math.round(t * 35);
      return `hsla(${hue}, ${sat}%, ${light}%, 0.9)`;
    });
    const links = indicator.portfolio_links || {};
    const container = canvas.parentElement;
    if (container) {
      container.style.display = 'block';
      container.style.width = '100%';
      container.style.height = 'clamp(320px, 55vw, 520px)';
    }
    canvas.style.width = '100%';
    canvas.style.height = '100%';

    const data = labels.map((label, i) => ({
      name: label,
      value: values[i] || 0,
      color: portfolioColors[label] || backgroundColors[i]
    }));

    new window.Chart(canvas.getContext('2d'), {
      type: 'treemap',
      data: {
        datasets: [{
          label: indicator.name,
          data: data,
          key: 'value',
          backgroundColor: (ctx) => ctx.raw?._data?.color || backgroundColors[ctx.dataIndex] || '#2C5F5A',
          borderColor: 'hsla(195, 35%, 15%, 1)',
          borderWidth: 1,
          labels: {
            display: true,
            color: '#ffffff',
            font: { size: 11, weight: '600' },
            formatter: (ctx) => ctx.raw?._data?.name || ''
          }
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          title: { display: true, text: indicator.name, font: { size: 13, weight: 600 }, padding: { top: 6, bottom: 6 } },
          tooltip: { enabled: false }
        },
        onHover: (event, elements) => {
          const target = event.native && event.native.target;
          if (target) target.style.cursor = elements && elements.length ? 'pointer' : 'default';
        },
        onClick: (event, elements, chart) => {
          if (!elements || !elements.length) return;
          const index = elements[0].index;
          const company = chart.data.datasets[0].data[index]?._data;
          const url = company && links[company.name];
          if (url) window.open(url, '_blank', 'noopener,noreferrer');
        }
      }
    });
  }

  function renderBarChart(canvas, indicator, labels, values) {
    const links = indicator.portfolio_links || {};
    const container = canvas.parentElement;
    if (container) {
      container.style.display = 'block';
      container.style.width = '520px';
      container.style.height = Math.max(480, labels.length * 22) + 'px';
    }
    canvas.width = 520;
    canvas.height = Math.max(480, labels.length * 22);

    const backgroundColors = labels.map((_, i) => {
      const t = i / Math.max(labels.length - 1, 1);
      const hue = 195;
      const sat = 35 - Math.round(t * 20);
      const light = 30 + Math.round(t * 35);
      return `hsla(${hue}, ${sat}%, ${light}%, 0.9)`;
    });
    const borderColors = labels.map(() => 'hsla(195, 35%, 15%, 1)');

    new window.Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: labels.slice().reverse(),
        datasets: [{
          label: indicator.name,
          data: values.slice().reverse(),
          backgroundColor: backgroundColors.slice().reverse(),
          borderColor: borderColors.slice().reverse(),
          borderWidth: 1,
          borderRadius: 2
        }]
      },
      options: {
        responsive: false,
        maintainAspectRatio: false,
        indexAxis: 'y',
        animation: { duration: 300 },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: function(context) {
                return context.label;
              }
            }
          },
          title: {
            display: true,
            text: indicator.name,
            font: { size: 13, weight: 600 },
            padding: { top: 6, bottom: 6 }
          }
        },
        scales: {
          x: {
            beginAtZero: true,
            display: false
          },
          y: {
            ticks: { font: { size: 10 } },
            grid: { display: false }
          }
        },
        onMouseMove: (event, elements, chart) => {
          const target = event.native && event.native.target;
          if (target) target.style.cursor = hitTest(event, elements, chart) ? 'pointer' : 'default';
        },
        onClick: (event, elements, chart) => {
          const index = hitTest(event, elements, chart);
          if (index === null) return;
          const label = chart.data.labels[index];
          const url = links && links[label];
          if (url) {
            window.open(url, '_blank', 'noopener,noreferrer');
          }
        }
      }
    });
  }

  async function render(root) {
    if (!root) return;
    const containers = Array.from(root.querySelectorAll('.journal-chart:not([data-rendered])'));
    if (!containers.length) return;

    containers.forEach(container => {
      container.dataset.rendered = 'true';
    });

    try {
      const data = await loadFinancialData();
      await Promise.all(containers.map(async container => {
        try {
          await renderChart(container, data.indices || []);
        } catch (error) {
          console.error('Embedded chart render failed:', error);
          showError(container);
        }
      }));
    } catch (error) {
      console.error('Embedded chart resources failed to load:', error);
      containers.forEach(showError);
    }
  }

  window.ChartRenderer = { render };
})();

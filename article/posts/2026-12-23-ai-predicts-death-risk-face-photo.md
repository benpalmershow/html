---
date: 2026-12-23T16:16:00Z
category: society
summary: University of Copenhagen researchers trained an AI model on 27,660 emergency department face photos. It beat triage scores, vital signs, and blood chemistry at predicting death within days, and it flagged a high risk subgroup that standard scoring calls low risk.
tags: ["ai", "healthcare"]
---

<iframe width="560" height="315" src="https://www.youtube.com/embed/NC1tCGKhX68" title="Can AI Predict Your Death From One Photo?" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>

### <i data-lucide="scan-face" class="post-icon"></i> **Clinical Gestalt, Quantified**

A University of Copenhagen team trained deep neural networks on 27,660 facial photographs from Danish emergency departments and found the model predicts death better than existing triage tools. The median patient was 73 years old, 14,127 died during follow-up, and the model also worked on an external Wikipedia celebrity dataset.

Discrimination reached an AUC (area under the receiver operating characteristic curve) of 0.80 for death within three days and 0.77 within 30 days, outperforming triage level, Early Warning Score, vital signs, blood chemistry, and estimated face age. Patients with a high Early Warning Score and top quartile face score had roughly thirty times the 30 day mortality of low risk patients; among patients the standard score called low risk, the highest face score quartile identified a subgroup with an odds ratio of 13.39 for death.

Heat maps show the model concentrating on the centre of the face: eyes, nose, mouth, forehead, skin tone, and complexion. It performed especially well on heart disease, COPD, diabetes, chronic kidney disease, and frailty. No single feature explains the result; the model stacks many weak signals into a usable risk estimate.

The caution is obvious: a cohort with median age 73 in Danish emergency departments is not the whole world, and skin tone is part of the signal. The authors say the tool is not ready for clinical use and should supplement medical judgment.

A photograph takes seconds on a standard smartphone, while vital signs require equipment and blood chemistry requires a lab. That near free triage signal has value in crowded emergency departments, telemedicine, and poorer settings. Lead author Indra Heckenbach founded Senescope and filed a provisional patent; the company is private. The work was funded by the Novo Nordisk Foundation and the Danish Cancer Society.

- [University of Copenhagen announcement](https://www.ku.dk/news/all-news/ai-can-predict-a-patients-risk-of-death-simply-by-looking-at-a-photograph) 
- [Nature Communications paper](https://www.nature.com/articles/s41467-026-79581-8)

#### Companies to watch:
- [TEM](https://www.perplexity.ai/finance/TEM) - Tempus AI, listed clinical AI prognostication; Senescope, the lead author's facial risk company, stays private for now
- [NVO](https://www.perplexity.ai/finance/NVO) - Novo Nordisk, obesity/diabetes drugmaker whose costs weigh on families and the fiscal outlook
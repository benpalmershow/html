import json
d = json.load(open('json/financials-data.json'))
for i in d['indices']:
    name = i.get('name','').lower()
    iid = i.get('id','').lower()
    if 'pmi' in name or 'pmi' in iid or 'composite' in name:
        print(i['id'], '| category=', i.get('category'), '| agency=', i.get('agency'), '| name=', i.get('name'))
        print('   2026 nov:', i.get('2026',{}).get('november'), ' dec:', i.get('2026',{}).get('december'), ' lastUpdated:', i.get('lastUpdated'))
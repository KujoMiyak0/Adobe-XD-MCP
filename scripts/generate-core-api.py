"""Generate native XD method descriptors from the AdobeDocs source revision."""
import argparse,json,re,subprocess
from pathlib import Path
parser=argparse.ArgumentParser();parser.add_argument('--docs',required=True);opts=parser.parse_args()
repo=Path(opts.docs);project=Path(__file__).resolve().parents[1]
index=json.loads((project/'data/official-api-index.json').read_text(encoding='utf-8'))
pages={p['title']:p for p in index['pages'] if p['page'].startswith('develop/reference/') and '/' not in p['page'].removeprefix('develop/reference/') and not p['page'].split('/')[-1].endswith('index.md') and not p['page'].endswith('how-to-read.md')}
modules={'application','assets','clipboard','cloud','commands','scenegraph','viewport'}
def snake(s):return re.sub(r'(?<=[a-z0-9])(?=[A-Z])','_',s).replace('.','_').lower()
entries=[]
for owner,page in pages.items():
 raw=subprocess.check_output(['git','show','HEAD:src/pages/'+page['page']],cwd=repo).decode('utf-8-sig')
 sections=list(re.finditer(r'^#{2,6}\s+(.+)$',raw,re.M));seen=set()
 for i,section in enumerate(sections):
  h=section[1].strip().strip('`');match=re.fullmatch(r'(new )?([A-Za-z_$][\w.$]*)\(.*\)',h)
  if not match:continue
  kind='constructor' if match[1] else 'method';member=match[2]
  key=(kind,member)
  if key in seen:continue
  seen.add(key)
  # Merge documented overload subsections into one native method descriptor.
  fragments=[]
  for j,other in enumerate(sections):
   oh=other[1].strip().strip('`');om=re.fullmatch(r'(new )?([A-Za-z_$][\w.$]*)\(.*\)',oh)
   if om and ('constructor' if om[1] else 'method',om[2])==key:
    fragments.append(raw[other.end():sections[j+1].start() if j+1<len(sections) else len(raw)].strip())
  body='\n\n'.join(fragments)
  sigs=re.findall(r'^▸\s*(.+)',body,re.M)
  signature=' | '.join(dict.fromkeys(sigs)) or h
  target={'$module':owner} if owner in modules else {'$global':'selection'} if owner=='selection' else {'$global':'root'} if owner=='RootNode' else None
  if kind=='constructor':target={'$module':'scenegraph'}
  # XD 57 native reflection and invocation identify newFrom as a class method.
  # The AdobeDocs source incorrectly labels it as an instance method.
  if owner=='Matrix3D' and member=='newFrom':target={'$module':'scenegraph','path':['Matrix3D']}
  summary=[]
  for line in body.splitlines():
   if line.strip() and not line.startswith(('▸','|','**','```','<','//','    ','  ','- ')) and len(line)>15:summary.append(line.strip())
   if summary:break
  entries.append({'tool':'xd_api_'+snake(owner)+'_'+('new' if kind=='constructor' else snake(member)),'owner':owner,'member':member,'kind':kind,'defaultTarget':target,'path':[owner] if kind=='constructor' else member.split('.'),'context':'panel' if owner in {'viewport','clipboard','cloud'} or owner=='application' and member in {'editDocument','createRenditions'} else 'edit','signature':signature,'summary':' '.join(summary)[:350],'url':page['url']+'#'+re.sub(r'[^a-z0-9]','',h.lower()),'documentation':body})
assert len([x for x in entries if x['kind']=='method'])==145
assert len([x for x in entries if x['kind']=='constructor'])==10
assert len({x['tool'] for x in entries})==len(entries)
(project/'data/core-api-methods.json').write_text(json.dumps({'source':index['source'],'revision':index['revision'],'entries':entries},ensure_ascii=False,indent=2),encoding='utf-8')
print('Generated',len(entries),'descriptors')

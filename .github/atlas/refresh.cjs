const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict')
const root=path.resolve('../../ferroelectric-atlas')
const config=fs.readFileSync(path.join(root,'config.js'),'utf8')
const {snapshot,centers,rules}=vm.runInNewContext(config+'\n;({snapshot,centers,rules})',{}, {timeout:1000})
const P=Array.from({length:snapshot.parts},(_,i)=>JSON.parse(fs.readFileSync(path.join(root,'data/works-'+i+'.json')))).flat()
assert.equal(P.length,snapshot.count)
const authorFile=n=>path.join(root,'authors',n+'.json')
const institutions=JSON.parse(fs.readFileSync(authorFile('institutions'))),orgIndex=new Map(institutions.map((v,i)=>[v,i]))
const records=Array.from({length:Math.ceil(P.length/3500)},(_,k)=>JSON.parse(fs.readFileSync(authorFile(k)))).flat()
assert(records.length===P.length&&records.every((r,i)=>r[0]===P[i].id))
const aliasMap=new Map()
for(let n=0;n<(snapshot.aliasParts||4);n++)for(let [id,...names] of JSON.parse(fs.readFileSync(authorFile('aliases-'+n))))aliasMap.set(id,new Set(names))
function authorRecord(id,list){
 const row=[id],names=[]
 for(const x of list){
  const aid=Number(x.author?.id?.match(/A(\d+)$/)?.[1])||0
  const raw=x.raw_author_name?.trim()
  if(aid&&raw&&raw.length<=125&&!/[@<>]/.test(raw)&&raw.toLowerCase()!==x.author.display_name?.toLowerCase()){
   if(!aliasMap.has(aid))aliasMap.set(aid,new Set)
   aliasMap.get(aid).add(raw)
  }
  const orgs=(x.institutions||[]).map(v=>v.display_name).filter(Boolean).map(v=>{
   if(!orgIndex.has(v)){orgIndex.set(v,institutions.length);institutions.push(v)}
   return orgIndex.get(v)
  })
  names.push(x.author?.display_name||'')
  row.push(aid,orgs.length>1?orgs:orgs[0]||0)
 }
 if(names.some(v=>v.includes(', ')))row.push(names)
 return row
}
const now=new Date(Date.now()+9*3600000),date=now.toISOString().slice(0,10),year=now.getUTCFullYear()
const key=process.env.OPENALEX_KEY
const full=!!key && now.getUTCMonth()%3===0
const from=full?'2000-01-01':new Date(Date.UTC(year,now.getUTCMonth()-6,1)).toISOString().slice(0,10)
const idMap=new Map(P.map((p,i)=>[p.id,i])),refs=new Map
const terms='ferroelectric OR ferroelectrics OR ferroelectricity OR ferroelectrically OR antiferroelectric OR antiferroelectrics OR antiferroelectricity OR antiferroelectrically'
const regex=rules.map(s=>new RegExp(s,'i'))
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function main(){
let cursor='*',read=0,total=-1,attempts=0
do{
 const u=new URL('https://api.openalex.org/works')
 u.search=new URLSearchParams({'search.title_abstract_keywords':terms,filter:'from_publication_date:'+from+',to_publication_date:'+date+',type:article|review',per_page:'100',select:'id,doi,title,publication_year,authorships,primary_location,abstract_inverted_index,referenced_works,cited_by_count,keywords,type',cursor})
 const r=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(60000),headers:key?{Authorization:'Bearer '+key}:{}})
 if((r.status===429||r.status>=500)&&attempts++<4){await sleep(Math.min(180,Math.max(5,Number(r.headers.get('retry-after'))||15))*1000);continue}
 assert.equal(r.status,200,'OpenAlex returned HTTP '+r.status)
 attempts=0
 const {meta,results}=await r.json()
 if(total<0)total=meta.count
 for(const a of results){
 const id=a.id.split('/').pop()
 assert(/^W\d+$/.test(id))
 let i=idMap.get(id)
 if(i==null){i=P.length;idMap.set(id,i);P.push({g:16,o:[]})}
 const p=P[i]
 Object.assign(p,{id,t:a.title||'(untitled)',j:a.primary_location?.source?.display_name||'',a:a.authorships.map(x=>x.author?.display_name).join(', '),y:a.publication_year,d:(a.doi||'').replace(/^https?:\/\/doi.org\//i,'').toLowerCase(),h:a.keywords.map(x=>x.display_name).join(' · ')})
 let words=[]
 for(let [s,nums] of Object.entries(a.abstract_inverted_index||{}))for(let n of nums)words[n]=s
 let text=[p.t,p.h,words.join(' ')].join(' ')
 p.m=regex.reduce((m,re,j)=>re.test(text)?m|(1<<j):m,words.length?1<<30:0)
 records[i]=authorRecord(id,a.authorships)
 refs.set(i,a.referenced_works.map(s=>s.split('/').pop()))
 }
 read+=results.length
 if(!results.length)break
 assert.notEqual(cursor,meta.next_cursor)
 cursor=meta.next_cursor
 await sleep(full?2400:1400)
}while(cursor)
assert(total>0 && read>=total*.995 && refs.size>=total*.98)
for(let [i,rs] of refs)P[i].o=[...new Set(rs.map(s=>idMap.get(s)).filter(j=>j!=null&&j!==i))]
console.log({date,from,read,added:P.length-snapshot.count})
rebuild()
}
function rebuild(){
const neighbors=P.map(()=>new Set)
P.forEach((p,i)=>p.o.forEach(j=>{neighbors[i].add(j);neighbors[j].add(i)}))
let seed=91,rand=()=> (seed=seed*16807%2147483647)/2147483647
for(let n=0;n<5;n++)for(let i=snapshot.count;i<P.length;i++){
 let hist=Array(16).fill(0)
 for(let j of neighbors[i])if(P[j].g<16)hist[P[j].g]++
 if(Math.max(...hist))P[i].g=hist.indexOf(Math.max(...hist))
}
P.forEach((p,i)=>{
 p.l=neighbors[i].size
 if(i>=snapshot.count){let [x,y,R]=centers[p.g],a=6.283*rand(),d=R*Math.sqrt(rand());p.x=+(x+d*Math.cos(a)).toFixed(2);p.v=+(y+d*Math.sin(a)).toFixed(2)}
})
assert(P.reduce((n,p)=>n+p.o.length,0)>1000000)
assert(records.length===P.length&&records.every((r,i)=>r[0]===P[i].id))
for(let i=0;i<records.length;i+=3500)fs.writeFileSync(authorFile(i/3500),JSON.stringify(records.slice(i,i+3500)))
fs.writeFileSync(authorFile('institutions'),JSON.stringify(institutions))
let aliases=[...aliasMap].map(([id,names])=>[id,...names])
let aliasParts=Math.ceil(aliases.length/12000)
for(let n=0;n<aliasParts;n++)fs.writeFileSync(authorFile('aliases-'+n),JSON.stringify(aliases.slice(n*12000,(n+1)*12000)))
let parts=0,batch=[],len=0
function save(){fs.writeFileSync(path.join(root,'data/works-'+(parts++)+'.json'),'[\n'+batch.join(',\n')+'\n]');batch=[];len=0}
for(let p of P){let line=JSON.stringify(p);if(len+Buffer.byteLength(line)>800000)save();batch.push(line);len+=Buffer.byteLength(line)+2}
if(batch.length)save()
for(let n=parts;n<snapshot.parts;n++)fs.unlinkSync(path.join(root,'data/works-'+n+'.json'))
fs.writeFileSync(path.join(root,'config.js'),config.split('const snapshot=')[0]+'const snapshot='+JSON.stringify({date,parts,aliasParts,count:P.length,...summary(P)})+';')
}
main().catch(e=>{console.error(e.message);process.exitCode=1})


function summary(P){
 const years={},groups=Array(17).fill(0)
 let links=0
 for(let p of P){years[p.y]=(years[p.y]||0)+1;groups[p.g]++;links+=p.o.length}
 const top=P.map((p,i)=>i).sort((a,b)=>P[b].l-P[a].l).slice(0,950)
 const ranks=new Map(top.map((i,k)=>[i,k]))
 const dots=top.map(i=>{let p=P[i];return [Math.round(p.x),Math.round(p.v),p.g,p.o.filter(j=>ranks.has(j)).slice(0,5).map(j=>ranks.get(j))]})
 return {links,groups,years,dots}
}

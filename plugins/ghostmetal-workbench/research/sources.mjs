const MAX_BODY = 4 * 1024 * 1024;
async function readBoundedText(response, limit = MAX_BODY) {
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => {});
        throw new Error('Bibliography response exceeds size limit');
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  const text = await response.text();
  if (text.length > limit) throw new Error('Bibliography response exceeds size limit');
  return text;
}
export function normalizeDoi(value = '') {
  return String(value).trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').toLowerCase();
}
export const plain = value => String(value || '').replace(/<[^>]*>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
export async function getJson(url, {fetchImpl = fetch, timeoutMs = 30000} = {}) {
  const response = await fetchImpl(url, {redirect:'error',headers:{Accept:'application/json','User-Agent':'GMResearchWorkbench/1.0 (local scientific reference validation)'},signal:AbortSignal.timeout(timeoutMs)});
  if (!response.ok) throw new Error('Bibliography HTTP ' + response.status);
  const text = await readBoundedText(response, MAX_BODY);
  return JSON.parse(text);
}
function fromEuropePmc(r) {
  const doi = normalizeDoi(r.doi);
  const pmid = r.source === 'MED' ? String(r.id) : r.pmid ? String(r.pmid) : '';
  const types = r.pubTypeList?.pubType || [];
  return {id:doi ? 'doi:'+doi : pmid ? 'pmid:'+pmid : 'epmc:'+r.source+':'+r.id,
    doi,pmid,pmcid:r.pmcid || '',title:plain(r.title),authors:plain(r.authorString),
    year:String(r.pubYear || ''),journal:plain(r.journalTitle || r.journalInfo?.journal?.title),
    url:pmid ? 'https://pubmed.ncbi.nlm.nih.gov/'+pmid+'/' : doi ? 'https://doi.org/'+doi : 'https://europepmc.org/article/'+r.source+'/'+r.id,
    abstract:plain(r.abstractText),publicationTypes:types,
    primaryCandidate:types.some(t=>/journal article|clinical trial|research article|comparative study/i.test(t)) && !types.some(t=>/review|editorial|comment|guideline|meta-analysis/i.test(t)),
    readScope:r.abstractText ? 'abstract' : 'metadata',metadataProviders:['Europe PMC'],
    retrievedAt:new Date().toISOString()};
}
function fromCrossref(r) {
  const doi = normalizeDoi(r.DOI);
  return {id:'doi:'+doi,doi,pmid:'',pmcid:'',title:plain(r.title?.[0]),authors:(r.author || []).slice(0,30).map(a=>[a.given,a.family].filter(Boolean).join(' ')).join(', '),
    year:String((r.published?.['date-parts'] || r.created?.['date-parts'] || [[]])[0][0] || ''),
    journal:plain(r['container-title']?.[0]),url:'https://doi.org/'+doi,abstract:plain(r.abstract),
    publicationTypes:[r.type || ''],primaryCandidate:false,readScope:r.abstract?'abstract':'metadata',metadataProviders:['Crossref'],retrievedAt:new Date().toISOString()};
}
export function mergeSources(records) {
  const result = [];
  const canonicalTitle=s=>plain(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  for (const record of records) {
    const existing = result.find(x=>(x.doi && x.doi===record.doi)||(x.pmid && x.pmid===record.pmid));
    if (!existing) { result.push({...record,metadataConflicts:[]}); continue; }
    if(existing.title && record.title && canonicalTitle(existing.title)!==canonicalTitle(record.title)) {
      existing.metadataConflicts.push({field:'title',providers:record.metadataProviders,reportedValue:record.title});
    }
    if(existing.pmid && record.pmid && existing.pmid!==record.pmid) existing.metadataConflicts.push({field:'pmid',providers:record.metadataProviders,reportedValue:record.pmid});
    existing.metadataProviders=[...new Set([...existing.metadataProviders,...record.metadataProviders])];
    if (!existing.pmid) existing.pmid=record.pmid;
    if (!existing.abstract && record.abstract) {existing.abstract=record.abstract;existing.readScope=record.readScope;}
    existing.primaryCandidate ||= record.primaryCandidate;
    existing.publicationTypes=[...new Set([...existing.publicationTypes,...record.publicationTypes])];
  }
  return result.map(r=>({...r,metadataStatus:r.metadataConflicts.length?'conflict':r.metadataProviders.length>1?'cross-registry-agreement':'registry-record-checked'}));
}
export function extractPmcParagraphs(xml, query='') {
  const body=String(xml).match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1];
  if(!body)return [];
  const tokens=[...new Set(String(query).toLowerCase().match(/[a-zа-яё]{4,}/gi)||[])].filter(x=>!['that','this','their','with','from','were','have','study','which','about','through'].includes(x));
  const paragraphs=[...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m,i)=>({paragraph:i+1,text:plain(m[1])})).filter(p=>p.text.length>=80);
  const ranked=paragraphs.map(p=>({...p,score:tokens.reduce((n,t)=>n+(p.text.toLowerCase().includes(t)?1:0),0)})).sort((a,b)=>b.score-a.score||a.paragraph-b.paragraph).slice(0,4);
  return ranked.sort((a,b)=>a.paragraph-b.paragraph).map(p=>({paragraph:p.paragraph,text:p.text.slice(0,3500)}));
}
async function readPmcText(source,query,options) {
  if(!/^PMC\d+$/.test(source.pmcid || ''))return source;
  const url='https://www.ebi.ac.uk/europepmc/webservices/rest/'+source.pmcid+'/fullTextXML';
  try{
    const response=await (options.fetchImpl || fetch)(url,{redirect:'error',headers:{Accept:'application/xml'},signal:AbortSignal.timeout(options.fullTextTimeoutMs || 20000)});
    if(!response.ok)throw new Error('Full text HTTP '+response.status);
    const xml=await readBoundedText(response, MAX_BODY);
    const excerpts=extractPmcParagraphs(xml,query).map(p=>({locator:source.pmcid+': full text paragraph '+p.paragraph,text:p.text}));
    if(!excerpts.length)throw new Error('No machine-readable body paragraphs');
    return {...source,readScope:'abstract and selected full text paragraphs',fullTextUrl:url,excerpts,
      fullTextStatus:'ok',fullTextLimitation:'Selected prose paragraphs only; tables, figures, PDF page numbers and supplemental files were not read.'};
  }catch(error){return {...source,fullTextStatus:'unavailable',fullTextError:error.message};}
}
export async function collectSources({query, citations=[], maxSources=5,readFullText=true}, options={}) {
  const limit=Math.max(1,Math.min(8,Number(maxSources)||5));
  const cleanCitations=citations.slice(0,8).map(c=>typeof c==='string'?{doi:c}:c);
  const jobs=[];
  if (query) jobs.push({provider:'Europe PMC search',url:'https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&pageSize='+limit+'&query='+encodeURIComponent(String(query).slice(0,1000)),kind:'epmc'});
  for(const c of cleanCitations) {
    if(c.pmid && /^\d+$/.test(String(c.pmid))) jobs.push({provider:'Europe PMC PMID',url:'https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&query='+encodeURIComponent('EXT_ID:'+c.pmid+' AND SRC:MED'),kind:'epmc'});
    const doi=normalizeDoi(c.doi);
    if(doi && /^10\.\d{4,9}\/\S+$/.test(doi)) {
      jobs.push({provider:'Crossref DOI',url:'https://api.crossref.org/works/'+encodeURIComponent(doi),kind:'crossref'});
      jobs.push({provider:'Europe PMC DOI',url:'https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&resultType=core&query='+encodeURIComponent('DOI:"'+doi+'"'),kind:'epmc'});
    }
  }
  const outcomes=await Promise.allSettled(jobs.map(j=>getJson(j.url,options)));
  const records=[], searches=[], errors=[];
  outcomes.forEach((o,i)=>{
    const j=jobs[i];
    searches.push({provider:j.provider,url:j.url,status:o.status==='fulfilled'?'ok':'failed'});
    if(o.status==='rejected') {errors.push({provider:j.provider,error:o.reason.message});return;}
    if(j.kind==='crossref' && o.value.message?.DOI) records.push(fromCrossref(o.value.message));
    else for(const r of o.value.resultList?.result || []) records.push(fromEuropePmc(r));
  });
  let sources=mergeSources(records).slice(0,limit);
  if(readFullText) {
    const fullTextCandidates=sources.slice(0,3);
    const textResults=await Promise.all(fullTextCandidates.map(s=>readPmcText(s,query,options)));
    sources=[...textResults,...sources.slice(3)];
  }
  return {sources,searches,errors};
}

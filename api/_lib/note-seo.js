// Only accept the public preview. Never load the underlying PDF or a paid continuation.
const subjects = [
  ['Geography', /\b(?:geo|geography|geographical)\b|भूगोल/i, 'geography-notes'],
  ['Modern history', /modern history|आधुनिक इतिहास/i],
  ['Medieval history', /medieval history|मध्यकालीन (?:भारत का )?इतिहास/i, 'medieval-history-notes'],
  ['History', /\bhistory\b|इतिहास/i],
  ['Indian polity', /\bpolity\b|indian constitution|राजव्यवस्था|भारतीय संविधान/i, 'polity-notes'],
  ['Economics', /\beconomics\b|अर्थशास्त्र|अर्थव्यवस्था/i, 'economics-notes'],
  ['Essay writing', /\bessays?\b|निबंध/i],
  ['Vocabulary', /\bvocabulary\b|शब्दावली/i],
  ['Mathematics', /\bmath(?:s|ematics)?\b|गणित/i],
  ['Physics', /\bphysics\b|भौतिकी/i],
  ['Chemistry', /\bchemistry\b|रसायन विज्ञान/i],
  ['Biology', /\bbiology\b|जीव विज्ञान/i],
  ['Social science', /social science|सामाजिक विज्ञान/i],
  ['General knowledge', /general knowledge|सामान्य ज्ञान/i,'static-gk-notes']
];
const concepts = [
  'Natural vegetation and wildlife','Population density','Population growth','Population distribution',
  'Migration','Biodiversity','Natural resources','Tropical evergreen forests','Tropical deciduous forests',
  'Fundamental rights','Directive principles','Parliament','Preamble','Inflation','National income',
  'French Revolution','Russian Revolution','Industrial Revolution','Electoral politics',
  'Laws of motion','Gravitation','Thermodynamics','Chemical reactions','Photosynthesis',
  'Synonyms','Antonyms','मानव प्रतिभा','प्राकृतिक कानून','जनसंख्या','मौलिक अधिकार','मुद्रास्फीति'
];
const matchSubject = title => subjects.find(([,pattern])=>pattern.test(title));
const clean = s=>s.replace(/\s+/g,' ').trim();
function shorten(s,n){
  if(s.length<=n)return s;
  const words=s.slice(0,n-1).replace(/\s+\S*$/u,'');
  return Array.from(words).slice(0,n-1).join('')+'…';
}
function previewInfo(title,preview,language,price){
  title=clean(title).replace(/\s+\(1\)$/,'').replace(/\bch\.\s*(\d+)/i,'Chapter $1').replace(/\bgeo\b/i,'Geography') || clean(title);
  const subject=matchSubject(title);
  const lines=preview.split('\n').map(clean).filter(Boolean);
  const text=clean(title+' '+preview).toLowerCase();
  const topics=new Set();
  const chapter=lines.slice(0,12).findIndex(s=>/^(chapter|अध्याय)\s*[-.:]?\s*\d{1,3}$/i.test(s));
  if(chapter>=0){
    let heading=lines[chapter+1]||'';
    if(/\band$/i.test(heading))heading+=' '+(lines[chapter+2]||'');
    if(/^[\p{L}\p{M} &-]{4,62}$/u.test(heading)&&!/^(date|page|introduction|name|exercise|index)$/i.test(heading))topics.add(heading);
  }
  for(const name of concepts){
    const pos=text.indexOf(name.toLowerCase());
    if(pos>=0&&!/[\p{L}\p{M}]/u.test(text[pos-1]||'')&&!/[\p{L}\p{M}]/u.test(text[pos+name.length]||''))topics.add(name);
  }
  for(const line of lines){
    const h=line.match(/^(?:#{1,3} |(?:topic|unit|chapter|अध्याय|विषय)\s*\d{0,3}\s*[:.–-]\s*|\d{1,2}\.\d{1,2}\s+)([\p{L}\p{M}][\p{L}\p{M} &-]{3,55})$/iu);
    if(h)topics.add(h[1]);
  }
  const list=[...topics].filter((t,i,all)=>all.findIndex(x=>x.toLowerCase()===t.toLowerCase())===i).slice(0,5);
  const medium=({__proto__:null,hi:'Hindi',hindi:'Hindi','हिन्दी':'Hindi','हिंदी':'Hindi',en:'English',english:'English',bilingual:'Bilingual'})[language.trim().toLowerCase()] || '';
  const access=price>0?'Paid':'Free';
  const heading=list.find(t=>!title.toLowerCase().includes(t.toLowerCase()));
  const label=heading&&title.length<50?title+' – '+heading:title;
  const seoTitle=shorten(label,82)+' | '+[access,medium,/\bpdf\b/i.test(label)?'':'PDF'].filter(Boolean).join(' ')+' | FreeCVResume';
  const snippet=lines.find(s=>s.length>=55&&s.length<=240&&/[.।!?]$/.test(s)&&!/@|https?:|www\.|\d{6}|(?:roll|phone|mobile|centre|center|contact|copyright|test code)\b/i.test(s)&&s.split(' ').length>=8&&(s.match(/[\p{L}\p{M}]/gu)||[]).length>s.length*0.65);
  const intro=(price?'Preview ':'Read ')+shorten(title,95)+(medium&&medium!=='Bilingual'&&!title.toLowerCase().includes(medium.toLowerCase())?' in '+medium:'')+(price?' before buying the PDF for ₹'+price.toFixed(2):' for free')+'.';
  const detail=list.length?'Topics in the preview include '+list.join(', ')+'.':snippet&&!price?'From the notes · “'+snippet+'”':'';
  // Only quote an explicit definition, never synthesize an answer from a broken OCR line.
  const definitions=[];
  for(const line of lines){
    const m=line.match(/^([\p{L}\p{M} -]{3,38}) (?:is defined as|refers to|means) ([^.!?]{12,150})\.$/iu);
    if(!m||/[@<>:/]|www\.|\d{6}/i.test(line)||/^(this|that|it|the following|he|she|which|what)\b/i.test(m[1]))continue;
    definitions.push([m[1],line]);
    if(definitions.length===2)break;
  }
  const summary=shorten(clean(intro+' '+detail),175);
  return {title,subject,list,definitions,medium,seoTitle,summary,intro,detail};
}
function related(info,id,rows){
  const tokens=s=>new Set(clean(s.toLowerCase()).split(/[^\p{L}\p{M}]+/u).filter(w=>w.length>=4&&!/^(?:chapter|notes|class|test|exam|study|hindi|english|free|medium|copy|paper|part|important|with|from|this|that|complete|revision)$/.test(w)));
  const words=tokens(info.title+' '+info.list.join(' '));
  const seen=new Set([info.title.toLowerCase()]);
  return rows.flatMap(x=>{
    if(!x||x.id===id||!/^custom-note-[A-Za-z0-9-]{8,100}$/.test(x.id)||!x.title)return [];
    const title=clean(String(x.title)).slice(0,180);
    const subject=matchSubject(title);
    if(subject&&info.subject&&subject!==info.subject)return [];
    const exam=/\b(rrb|upsc|ssc|jee|neet|csat|ibps)\b/i.exec(info.title)?.[1];
    const sameExam=exam&&new RegExp('\\b'+exam+'\\b','i').test(title);
    const score=(sameExam?3:0)+(subject&&subject===info.subject?5:0)+[...tokens(title)].filter(t=>words.has(t)).length;
    return score?[{id:x.id,title,score}]:[];
  }).sort((a,b)=>b.score-a.score).filter(x=>{
    const key=x.title.toLowerCase();
    if(seen.has(key))return false;
    seen.add(key);return true;
  }).slice(0,3);
}
function sections(info,price,rows,escape){
  const {intro,detail,list,medium,subject}=info;
  const qa=(q,a)=>'<details><summary>'+escape(q)+'</summary><p>'+escape(a)+'</p></details>';
  const overview='<section><h2>PDF overview</h2><p>'+escape(intro)+'</p>'+
    (list.length?'<h3>Topics in the preview</h3><ul>'+list.map(t=>'<li>'+escape(t)+'</li>').join('')+'</ul>':detail?'<p>'+escape(detail)+'</p>':'')+'</section>';
  const links=rows.map(x=>'<li><a href="/notes/'+encodeURIComponent(x.id)+'">'+escape(x.title)+'</a></li>');
  if(subject?.[2])links.push('<li><a href="/'+subject[2]+'.html">'+subject[0]+' study guide</a></li>');
  const more='<section><h2>Questions about this PDF</h2>'+
    info.definitions.map(([term,line])=>qa('How does the preview define “'+term+'”?','“'+line+'”')).join('')+
    (medium?qa('What language is listed for this PDF?',medium==='Bilingual'?'The creator lists this PDF as bilingual. Check the preview for the languages used.':'The creator lists this PDF in '+medium+'.'):'')+
    qa('How do I read the full PDF?',price?'Use “View sample and buy securely” to preview the note. Full access costs ₹'+price.toFixed(2)+' after payment verification.':'Select “Open free note” above to read the original pages, including diagrams that may be missing from the text preview.')+
    '</section>'+(links.length?'<nav aria-label="Related study material"><h2>Related study material</h2><ul>'+links.join('')+'</ul></nav>':'');
  return {overview,more};
}
module.exports={previewInfo,related,sections};

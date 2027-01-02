const test=require('node:test'), assert=require('node:assert/strict'),vm=require('node:vm');
const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
function setup(){
 const store=new Map(), cards=[], account={id:'me'};
 const nodes={noteAccess:{value:'free'},followingOnly:{getAttribute(){return this.active?'true':'false'}},
 notesSortSelect:{value:'popular'},studyNotesContainer:{querySelectorAll:()=>cards,appendChild(c){cards.splice(cards.indexOf(c),1);cards.push(c)}}};
 const c=vm.createContext({getActiveCreatorAccount:()=>account,document:{getElementById:id=>nodes[id],querySelectorAll:()=>cards},
 localStorage:{getItem:key=>store.get(key),setItem:(key,v)=>store.set(key,v),removeItem:key=>store.delete(key)},
 currentActiveLang:'hindi',currentActiveCategory:'upsc',currentActiveSub:'all-sub',builtinNotesData:{}});
 vm.runInContext(html.slice(html.indexOf('var savedNotesOnly'),html.indexOf('function triggerManualSearch()')),c);
 c.enhanceStudyNoteCards=()=>{};
 function add(id,price,views,lang='bilingual',cat='upsc'){
  cards.push({dataset:{noteId:id,price:String(price),creatorId:id,views,created:100-views},style:{},querySelector:()=>null,
  getAttribute:key=>({'data-lang':lang,'data-categories':cat,'data-note-id':id,'data-keywords':'अर्थशास्त्र'}[key])});
 }
 return {c,account,store,nodes,add,visible:()=>cards.filter(x=>x.style.display==='flex').map(x=>x.dataset.noteId)};
}
test('free, exam and bilingual filters compose and use verified counts and dates',()=>{
 const {c,nodes,add,visible}=setup();
 add('a',0,3);add('b',9,99);add('c',0,7);add('d',0,20,'english');add('e',0,2,'hindi','neet');
 c.filterMainStudyNotes();assert.deepEqual(visible(),['c','a']);
 nodes.notesSortSelect.value='newest';c.applyNotesSort();assert.deepEqual(visible(),['a','c']);
 nodes.noteAccess.value='paid';c.filterMainStudyNotes();assert.deepEqual(visible(),['b']);
 assert.equal(c.normalizeStudySearchText('अर्थशास्त्र!'),'अर्थशास्त्र');
});
test('following uses creator IDs scoped to the current local account',()=>{
 const {c,nodes,add,visible,account}=setup();
 add('a',0,1);add('b',0,2);nodes.followingOnly.active=true;c.toggleCreatorFollow('a');
 assert.deepEqual(visible(),['a']);account.id='other';c.filterMainStudyNotes();assert.deepEqual(visible(),[]);
 account.id='me';c.toggleCreatorFollow('a');assert.deepEqual(visible(),[]);
});
test('reader and card bookmarks merge and removed items stay removed',()=>{
 const {c,store}=setup();
 store.set('fcv_reader_bookmarks_v1','["one","two"]');store.set('fcv_saved_study_notes_v1','["two","three"]');
 assert.deepEqual([...c.getSavedStudyNoteIds()],['two','three','one']);c.saveStudyNoteIds(['two']);
 assert.deepEqual([...c.getSavedStudyNoteIds()],['two']);
});

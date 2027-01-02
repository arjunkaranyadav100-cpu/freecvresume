const test=require("node:test"),assert=require("node:assert/strict");
const {facts}=require("../api/_lib/exam-article");
const {detail}=require("../api/_lib/exam-pages");
const {manual}=require("../api/_lib/exam-publish");
test("vacancies and dates from official listings without using exam years",()=>{
 const a=facts("Board Recruitment of 596 Administrative Officers Registration From 29-Dec-2026");
 assert.equal(a.count.value,596);
 assert.equal(a.start.value,"2026-12-29");
 assert.deepEqual(facts("SSC Exam 2027 - Phase 2, Recruitment for 2027 cycle"),{});
});
test("omit conflicts, invalid dates, mixed fees and reversed windows",()=>{
 const a=facts("Registration From 21-12-2026",["Total vacancies: 75\nApplication fee: Rs 100 or Rs 200\nExam date: 31/02/2027","Total vacancies: 89\nLast date to apply: 01-01-2026"]);
 assert.deepEqual(a,{});
});
test("key details are traced to the page and escaped",()=>{
 const fields=facts("Recruitment",["Notice","Total vacancies: 1,875\nAge limit: 18 to 27 years\nEducational qualification: Graduate\nSelection process: Written test\nApplication fee: Rs. 100\nPay scale: Level 4\nName of post: Junior Assistant"]);
 assert.equal(fields.count.value,1875);
 assert.equal(fields.post.page,2);
 assert.equal(fields.age.value,"18–27 years");
 assert.equal(fields.fee.value,"Rs. 100");
 const page=detail({source:"SSC",category:"Jobs & forms",slug:"vacancy",title:"New <script>alert()</script>",article_facts:{parsed:true,fields},url:"https://ssc.gov.in/n.pdf",first_seen:"2027-01-01T00:00:00Z"},[]);
 assert.match(page,/n.pdf#page=2/);
 assert.ok(!page.includes("<script>alert"));
 assert.match(page,/1,875 vacancies/);
 assert.match(page,/Confirm in the original notice/);
});
test("direct article import requires server authentication",async()=>{
 let code;
 await manual({headers:{},body:{}},{setHeader(){},status(n){code=n;return this},json(){}});
 assert.equal(code,401);
});
test("registration and age table distinguish post serials from totals",()=>{
 const fields=facts("Recruitment",["Opening Date for on-line Registration of Applications with Fee through website www.ibps.in. 01.01.2027\nLast Date of On-line Submission of Applications with Fee through website www.ibps.in. 14.01.2027","Post Name Age as on 01.01.2027 Educational Qualifications 02. Test Officer Minimum: 21 years Maximum: 32 years"]);
 assert.equal(fields.start.value,"2027-01-01");
 assert.equal(fields.end.value,"2027-01-14");
 assert.equal(fields.count,undefined);
 assert.match(fields.role2.value,/Test Officer · 21–32/);
});

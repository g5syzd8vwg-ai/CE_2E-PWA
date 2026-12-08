import { vault, validateSnapshot } from './storage.js';
import { loadQuestionBank, getSection, randomQuestion } from './bank.js';
import { buildPDF } from './pdf.js';

const $ = selector => document.querySelector(selector);
const app = $('#app');
const txt = value => String(value ?? '');
const esc = value => txt(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const dateNow = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const grades = ['', 'Excellent', 'Very Good', 'Good', 'Satisfactory', 'Below Satisfactory'];
const rankOptions = ['Chief Engineer', 'Second Engineer'];
const guidanceFields = [
  ['expected_answer','Expected Answer'],
  ['acceptable_alternatives','Acceptable Alternatives'],
  ['suggested_follow_up','Suggested Follow-up'],
  ['critical_red_flags','Critical Red Flags'],
  ['key_technical_points','Key Technical Points'],
  ['evaluation_guidance','Evaluation Guidance']
];
const experienceNames = ['Ship Type Experience','Trading Area Experience','2 Stroke / 4 Stroke Experience','Main Engine Experience','Auxiliary Engine Experience'];
const inspectionNames = ['Paris MOU, Tokyo MOU, etc.','USCG','RightShip','Classification attendance','Dry Dock experience — specify shipyard / vessel age','Delivery of newbuilding — specify shipyard','Experience with multinational crew'];
const purposeOptions = [['','Not specified'],['ce_initial','Chief Engineer — Initial Interview'],['se_initial','Second Engineer — Initial Interview'],['promotion_se','Promotion to Second Engineer'],['promotion_ce','Promotion to Chief Engineer']];
const navItems = [
  ['home','All Interviews'],['candidate','Candidate Details'],['contracts','Last Three Contracts'],
  ['experience','A. Experience Assessment'],['inspections','B. Internal / External Experience'],
  ['questionnaire','A. Questionnaire'],['conclusion','B. Conclusion'],['remarks','C. Remarks'],
  ['bank','Question Bank'],['backup','Backup / Restore'],['settings','Settings']
];
const state = {
  hasVault:false, bank:null, interviews:[], interview:null, tab:'home',
  guidance:{}, settings:{signatureDataUrl:''}, openedSection:1, openGuidanceSection:null, bankSection:1,
  exportMode:'complete', importMode:'merge', saveTimer:null, saveChain:Promise.resolve(),
  modal:null, pdfBlob:null, pdfUrl:null, pdfFilename:'', pdfAnnex:false, pdfTicket:0
};

function notify(message, bad=false) {
  const toast = $('#toast'); if (!toast) return;
  toast.textContent = message; toast.style.background = bad ? '#a4333d' : '#132f42';
  toast.classList.remove('hidden'); clearTimeout(notify.timer); notify.timer = setTimeout(() => toast.classList.add('hidden'), 5200);
}
function field(label, path, value, type='text', extra='') {
  return `<div class="field"><label>${esc(label)}</label><input type="${esc(type)}" data-path="${esc(path)}" value="${esc(value)}" ${extra}></div>`;
}
function area(label, path, value, rows=3, extra='') {
  return `<div class="field"><label>${esc(label)}</label><textarea data-path="${esc(path)}" rows="${rows}" ${extra}>${esc(value)}</textarea></div>`;
}
function selectField(label, path, value, options) {
  return `<div class="field"><label>${esc(label)}</label><select data-path="${esc(path)}">${options.map(([v,t]) => `<option value="${esc(v)}" ${String(v)===String(value??'')?'selected':''}>${esc(t)}</option>`).join('')}</select></div>`;
}
function badge(label, cls='') { return `<span class="badge ${cls}">${esc(label)}</span>`; }
function statusOf(row) { return row?.comment?.trim() && row?.grade ? 'Complete' : row?.comment?.trim() || row?.grade ? 'Partial' : 'Not Assessed'; }
function statusBadge(value) { return badge(value, value==='Complete'?'complete':value==='Partial'?'partial':value==='Completed'?'closed':'missing'); }
function questionTypeLabel(type, sectionNumber) { if(type==='knowledge_check') return 'Knowledge Check'; return Number(sectionNumber)>=12 ? 'Fault Identification' : 'Scenario-Based'; }
function fileName(interview) {
  const c = interview.candidate || {};
  const slug = value => txt(value).trim().replace(/\s+/g,'_').replace(/[^A-Za-z0-9_-]/g,'') || 'Unknown';
  return `CE_${slug(c.rank || 'Engineer')}_${slug(c.name || 'Candidate')}_${slug(c.date || dateNow())}.pdf`;
}
function setPath(object, path, value) {
  const parts = path.split('.'); let target = object;
  for (let i=0; i<parts.length-1; i++) { const key = parts[i]; if (!target[key] || typeof target[key] !== 'object') target[key] = /^\d+$/.test(parts[i+1]) ? [] : {}; target = target[key]; }
  target[parts.at(-1)] = value;
}
function getPath(object, path) { return path.split('.').reduce((value,key) => value?.[key], object); }

function newInterview() {
  const now=new Date().toISOString(),sections={};
  for(const section of state.bank.sections){const question=randomQuestion(section);sections[section.section_number]={questionId:question?.id||'',questionText:question?.question||'',questionType:question?.question_type||'',comment:'',grade:'',selectedAt:now};}
  return {id:crypto.randomUUID(),createdAt:now,updatedAt:now,status:'Draft',schemaVersion:1,
    candidate:{date:dateNow(),rank:'Chief Engineer',name:'',idNumber:'',vessel:''},
    contracts:[{company:'',vessel:'',rankPeriod:''},{company:'',vessel:'',rankPeriod:''},{company:'',vessel:'',rankPeriod:''}],
    experienceAssessment:experienceNames.map(()=>({remarks:''})),
    inspectionExperience:inspectionNames.map(()=>({yes:false,no:false,comments:''})),
    sections,overallAssessmentComments:'',acceptable:'',remarks:'',purpose:'',method:'',
    interviewer:{name:'',position:'',date:dateNow()}};
}

async function loadSession() {
  const keys = await vault.ids(), interviews = [];
  for (const key of keys) {
    if (!String(key).startsWith('interview:')) continue;
    const record = await vault.get(key);
    if (record) interviews.push(record);
  }
  state.interviews = interviews.sort((a,b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  state.guidance = await vault.get('privateGuidance', {});
  state.settings = await vault.get('settings', {signatureDataUrl:''});
  state.interview = null; state.tab = 'home'; state.openedSection = 1; state.openGuidanceSection = null;
  render();
}
async function saveInterview() {
  if (!state.interview || !vault.unlocked) return;
  const record = state.interview; record.updatedAt = new Date().toISOString();
  await vault.set('interview:' + record.id, record);
  const index = state.interviews.findIndex(item => item.id === record.id);
  if (index >= 0) state.interviews[index] = record; else state.interviews.unshift(record);
  state.interviews.sort((a,b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}
function queueSave() {
  if (!state.interview || !vault.unlocked) return;
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => {
    state.saveChain = state.saveChain.then(saveInterview).catch(error => notify('Autosave failed: ' + error.message, true));
  }, 450);
}
async function flushPendingSave() {
  clearTimeout(state.saveTimer); state.saveTimer = null;
  if (state.interview && vault.unlocked) state.saveChain = state.saveChain.then(saveInterview);
  await state.saveChain;
}

function renderLogin() {
  const title = state.hasVault ? 'Unlock CE Interview' : 'Create CE Interview PIN';
  app.innerHTML = `<main class="loginOuter"><form id="authForm" class="loginPanel">
    <div class="headline">CE INTERVIEW</div><p class="muted">Form 001 CE · Rev.2 / Dec.2027</p>
    <h2>${title}</h2>
    <div class="field"><label>Four-digit PIN</label><input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="${state.hasVault?'current-password':'new-password'}" required></div>
    ${state.hasVault?'':`<div class="field" style="margin-top:12px"><label>Confirm PIN</label><input name="pin2" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="new-password" required></div>`}
    <button type="submit">${state.hasVault?'Unlock':'Create encrypted local vault'}</button>
    <div class="notice error"><strong>Security note:</strong> the four-digit PIN is convenient but weak against offline guessing. AES-GCM encrypts local records; keep encrypted backups separately.</div>
    <p class="tiny muted">Online-only application. Interview records are stored in this browser's encrypted IndexedDB and are not uploaded to the server.</p>
  </form></main>`;
}
function render() {
  if (!vault.unlocked) { renderLogin(); return; }
  const visibleNav = state.interview ? navItems : navItems.filter(([key]) => ['home','bank','backup','settings'].includes(key));
  const activeTab = visibleNav.some(([key]) => key===state.tab) ? state.tab : 'home'; state.tab = activeTab;
  app.innerHTML = `<div class="appShell">
    <aside class="side"><div class="brand"><strong>CE INTERVIEW</strong><small>Form 001 CE · Rev.2 / Dec.2027</small></div>
      ${visibleNav.map(([key,label]) => `<button class="${state.tab===key?'active':''}" data-tab="${key}">${esc(label)}${key==='questionnaire'&&state.interview?` <span class="sectionMark">${completedSections()}/14</span>`:''}</button>`).join('')}
      <div class="foot">14 approved competencies · 700 questions<br>Local encrypted vault</div>
    </aside>
    <div class="main"><header class="topbar"><span class="name">CE Interview</span><span class="status">${state.interview?esc((state.interview.candidate?.rank||'Officer')+' · '+(state.interview.candidate?.name||'Unnamed candidate')):'Interview workspace'} · Vault unlocked</span><span class="grow"></span>
      ${state.interview?`<button class="secondary" data-action="print">Preview / Save PDF</button><button class="secondary" data-action="toggle-status">${state.interview.status==='Completed'?'Return to Draft':'Mark Completed'}</button>`:''}
      <button class="secondary" data-action="lock">Lock</button></header>
      <main class="content">${formTab()}</main>
    </div></div>`;
}
function completedSections() { return state.bank.sections.filter(section => statusOf(state.interview?.sections?.[section.section_number])==='Complete').length; }
function requireInterview() { return state.interview ? '' : `<section class="panel"><h2>No interview selected</h2><p class="muted">Create a new interview or open an existing record from All Interviews.</p><button data-tab="home">All Interviews</button></section>`; }

function formTab() {
  if (state.tab==='home') return homeView();
  if (state.tab==='bank') return bankView();
  if (state.tab==='backup') return backupView();
  if (state.tab==='settings') return settingsView();
  if (!state.interview) return requireInterview();
  switch (state.tab) {
    case 'candidate': return candidateView();
    case 'contracts': return contractsView();
    case 'experience': return experienceView();
    case 'inspections': return inspectionsView();
    case 'questionnaire': return questionnaireView();
    case 'conclusion': return conclusionView();
    case 'remarks': return remarksView();
    default: return homeView();
  }
}
function homeView() {
  const total = state.interviews.length, completed = state.interviews.filter(item=>item.status==='Completed').length;
  return `<h1>CE Interview</h1><p class="lead">Form 001 CE Rev.2 / Dec.2027 · Chief Engineer / Second Engineer · Initial Interview / Promotion</p>
    <div class="metrics"><div class="metric"><strong>${total}</strong>Interviews</div><div class="metric"><strong>${completed}</strong>Completed</div><div class="metric"><strong>700 / 700</strong>Approved & Active Questions</div><div class="metric"><strong>14 / 14</strong>Competencies</div></div>
    <div class="row" style="margin:20px 0"><button data-action="new">+ New Interview</button><button class="secondary" data-tab="bank">Question Bank</button><button class="secondary" data-tab="backup">Encrypted Backup</button></div>
    <section class="panel"><h2>Saved Interviews</h2>${total?`<div class="cards">${state.interviews.map(item=>`<div class="itemCard" data-open="${esc(item.id)}"><h3>${esc(item.candidate?.rank||'Officer')} — ${esc(item.candidate?.name||'Unnamed Candidate')}</h3><p>${esc(item.candidate?.date||'No date')} · ${esc(item.candidate?.vessel||'Vessel not entered')}</p>${badge(item.status,item.status==='Completed'?'closed':'missing')}<p class="tiny" style="margin-top:10px">Updated ${esc(new Date(item.updatedAt).toLocaleString())}</p><button class="secondary" data-open="${esc(item.id)}">Open Interview</button></div>`).join('')}</div>`:'<p class="muted">No saved interviews. Select New Interview to begin.</p>'}</section>`;
}
function candidateView() {
  const c=state.interview.candidate, ranks=rankOptions.map(value=>[value,value]);
  if(c.rank&&!rankOptions.includes(c.rank))ranks.unshift([c.rank,c.rank+' (previously saved)']);
  return `<h1>Candidate Details</h1><p class="lead">Form 001 CE — candidate and vessel information</p><section class="panel"><div class="grid">${field('Interview date','candidate.date',c.date,'date')}${field('Vessel','candidate.vessel',c.vessel)}${selectField('Rank','candidate.rank',c.rank,ranks)}${field('Candidate name','candidate.name',c.name)}${field('ID number','candidate.idNumber',c.idNumber)}</div></section>`;
}
function contractsView() {
  return `<h1>Previous Experience</h1><p class="lead">Previous experience — last three contracts</p>${state.interview.contracts.map((row,index)=>`<section class="panel"><h2>Contract ${index+1}</h2><div class="grid three">${field('Company name',`contracts.${index}.company`,row.company)}${field('Vessel name / Vessel type',`contracts.${index}.vessel`,row.vessel)}${field('Rank / Period in months',`contracts.${index}.rankPeriod`,row.rankPeriod)}</div></section>`).join('')}`;
}
function experienceView() {
  return `<h1>A. Experience Assessment</h1><p class="lead">Record the candidate’s professional experience in the remarks column.</p><section class="panel">${experienceNames.map((name,index)=>`<div class="formrow experienceRow"><div class="title">${index+1}. ${esc(name)}</div>${area('Remarks',`experienceAssessment.${index}.remarks`,state.interview.experienceAssessment[index]?.remarks,2)}</div>`).join('')}</section>`;
}
function inspectionsView() {
  return `<h1>B. Internal / External / Other Experience</h1><p class="lead">Record inspection, classification, dry-dock, newbuilding and multinational crew experience.</p><section class="panel"><div class="inspectionHeader"><strong>Type of inspection</strong><strong>Yes</strong><strong>No</strong><strong>Comments (Rank, Deficiencies, etc.)</strong></div>${inspectionNames.map((name,index)=>{const row=state.interview.inspectionExperience[index];return `<div class="inspectionRow"><div class="title">${esc(name)}</div><label class="checkline"><input type="checkbox" data-inspection-yes="${index}" ${row.yes?'checked':''}> Yes</label><label class="checkline"><input type="checkbox" data-inspection-no="${index}" ${row.no?'checked':''}> No</label>${area('Comments',`inspectionExperience.${index}.comments`,row.comments,2)}</div>`}).join('')}</section>`;
}
function guidancePanel(sectionNumber, row) {
  const entry=state.guidance?.[row.questionId];
  if (!entry || entry.question_text!==row.questionText) return `<div class="notice">Private Auditor Guidance is not imported for this exact Question ID and wording. Import the private guidance file in Question Bank.</div>`;
  return `<div class="auditorGuidance"><h3>Auditor Guidance — ${esc(row.questionId)}</h3>${guidanceFields.map(([key,label])=>`<div class="guidanceField"><strong>${esc(label)}</strong><p>${esc(entry[key]||'Not supplied')}</p></div>`).join('')}</div>`;
}
function questionnaireView() {
  const complete=completedSections();
  return `<h1>A. Questionnaire</h1><p class="lead">One selected question per competency. Ask the selected question, then enter one manual narrative comment and one manual evaluation for that section. Do not record individual answers in the question bank.</p>
    <div class="row spread"><div class="metric"><strong>${complete} / 14</strong>Complete assessments</div><p class="muted tiny">Question wording and IDs are fixed. Replacing a question clears only that section's comment and evaluation.</p></div>
    ${state.bank.sections.map(section=>{
      const n=section.section_number,row=state.interview.sections[n],expanded=state.openedSection===n,st=statusOf(row);
      const time=row.questionType==='knowledge_check'?'15–30 seconds':'30–60 seconds';
      return `<div class="qrow"><div class="qhead" data-expand="${n}" role="button" tabindex="0" aria-expanded="${expanded?'true':'false'}"><span class="num">${n}</span><div class="subject"><div class="qsection-title">${esc(section.section_name)}</div><div class="tiny muted">${esc(row.questionId)} · ${questionTypeLabel(row.questionType,n)} · ${time}</div>${expanded?'':`<div class="qsummary">${esc(row.questionText)}</div>`}</div>${statusBadge(st)}<span class="qchevron">${expanded?'▴':'▾'}</span></div>
      ${expanded?`<div class="qbody"><div class="qtext"><strong>${esc(row.questionId)}</strong><span class="muted tiny"> · ${questionTypeLabel(row.questionType,n)} · ${time}</span><p>${esc(row.questionText)}</p></div>
        <div class="qtools" style="margin:13px 0"><button class="secondary" data-reroll="${n}">↻ Reroll</button><button class="secondary" data-question-picker="${n}">Choose question — full text…</button><button class="secondary" data-guidance-toggle="${n}">${state.openGuidanceSection===n?'Hide':'Show'} Auditor Guidance</button><span class="muted tiny">50 approved questions in this section</span></div>
        ${state.openGuidanceSection===n?guidancePanel(n,row):''}
        <div class="grid">${area('Comments on reply — manual narrative',`sections.${n}.comment`,row.comment,4)}${selectField('Final evaluation — manual',`sections.${n}.grade`,row.grade,grades.map(g=>[g,g||'Not assessed']))}</div>
        <p class="tiny muted">Auditor Guidance is private and is not included in the official PDF. Comments and evaluation are never generated automatically.</p></div>`:''}</div>`;
    }).join('')}`;
}
function conclusionView() {
  return `<h1>B. Conclusion</h1><p class="lead">Overall assessment comments and manual Candidate Acceptable decision.</p><section class="panel">${area('Overall Assessment Comments','overallAssessmentComments',state.interview.overallAssessmentComments,5)}<div class="grid">${selectField('Candidate Acceptable','acceptable',state.interview.acceptable,[['','Not selected'],['yes','YES'],['no','NO']])}</div><p class="muted tiny">Candidate Acceptable remains a manual YES / NO decision. It is not generated from question grades.</p></section>`;
}
function remarksView() {
  const i=state.interview;
  return `<h1>C. Remarks</h1><p class="lead">Positive or Negative Aspects of Interview — manual entry.</p><section class="panel">${area('C. REMARKS (official PDF content)','remarks',i.remarks,7)}</section>
    <section class="panel"><h2>Interview Details / Completed by</h2><div class="grid">
      ${selectField('Purpose of interview','purpose',i.purpose,purposeOptions)}
      ${selectField('Interview method','method',i.method,[['','Not specified'],['office','Office: Face to Face'],['camera','Web Camera'],['telephone','Telephone']])}
      ${field('Completed by — Name','interviewer.name',i.interviewer.name)}${field('Completed by — Position','interviewer.position',i.interviewer.position)}${field('Completed by — Date','interviewer.date',i.interviewer.date,'date')}
    </div><p class="tiny muted">For telephone interviews, record identity verification details in Remarks, as required by the original form note.</p></section>`;
}
function bankView() {
  const section=getSection(state.bank,state.bankSection), guidanceCount=Object.keys(state.guidance||{}).length;
  return `<h1>Question Bank</h1><p class="lead">Owner-approved, read-only question bank — Form 001 CE Rev.2 / Dec.2027</p>
    <div class="metrics"><div class="metric"><strong>700 / 700</strong>Approved & Active</div><div class="metric"><strong>14</strong>Competencies</div><div class="metric"><strong>375</strong>Knowledge Check</div><div class="metric"><strong>250</strong>Scenario-Based</div><div class="metric"><strong>75</strong>Fault Identification</div></div>
    <section class="panel"><h2>Competency coverage</h2><div class="coverage-grid">${state.bank.sections.map(s=>{const k=s.questions.filter(q=>q.question_type==='knowledge_check').length,sc=s.questions.length-k;return `<div class="coverage-row"><span>${s.section_number}. ${esc(s.section_name)}</span><strong>${s.section_number===1?'50 Knowledge Check':s.section_number>=12?'25 Knowledge Check + 25 Fault ID':'25 Knowledge Check + 25 Scenario-Based'}</strong></div>`}).join('')}</div></section>
    <section class="panel"><h2>Approved questions</h2><div class="grid">${selectField('Section','@bankSection',String(state.bankSection),state.bank.sections.map(s=>[String(s.section_number),`${s.section_number} — ${s.section_name}`]))}<div class="metric"><strong>${section.questions.length}</strong>Approved questions in section</div></div>
      <input id="bankSearch" type="search" placeholder="Search this competency by ID or question wording…" style="margin:12px 0">
      <div id="bankQuestionList" style="max-height:430px;overflow:auto">${renderBankQuestions(section.questions)}</div></section>
    <section class="panel"><h2>Private Auditor Guidance Library</h2><div class="row"><div class="metric"><strong>${guidanceCount} / 700</strong>Guidance records imported</div><span class="muted tiny">Six fields per approved question · 4,200 fields total</span></div>
      <p class="notice">The private guidance file is deliberately kept outside the public GitHub Pages folder. Import it here after unlocking the encrypted vault. It will be stored in encrypted IndexedDB and included only in an Encrypted Complete Backup.</p>
      <div class="field"><label>Import private Auditor Guidance JSON</label><input id="guidanceFile" type="file" accept=".json,application/json"></div>
      <div class="row" style="margin-top:12px"><button data-action="guidance-import">Validate & Import Private Guidance</button></div>
    </section>`;
}
function renderBankQuestions(questions) {
  return questions.map(q=>`<div class="formrow" style="grid-template-columns:95px 1fr;gap:12px"><strong>${esc(q.id)}</strong><div>${esc(q.question)}<div class="tiny muted">${questionTypeLabel(q.question_type,state.bankSection)} · ${q.question_type==='knowledge_check'?'15–30 s':'30–60 s'}</div></div></div>`).join('');
}
function backupView() {
  return `<h1>Encrypted Backup / Restore</h1><p class="lead">Manual encrypted JSON backup using the same four-digit PIN.</p>
    <section class="panel"><h2>Export encrypted JSON</h2><div class="grid">${selectField('Export mode','@exportMode',state.exportMode,[['complete','Complete Backup — all interviews and private guidance'],['individual','Individual Interview — current interview']])}<div class="field"><label>Current interview</label><p>${esc(state.interview?.candidate?.name||'No interview selected')}</p></div></div><button data-action="backup-export">Export Encrypted JSON</button></section>
    <section class="panel"><h2>Import encrypted JSON</h2><div class="field"><label>Select an encrypted .json backup</label><input id="importFile" type="file" accept=".json,application/json"></div><div class="grid" style="margin:13px 0">${selectField('Import method','@importMode',state.importMode,[['merge','Merge with Existing Data'],['full','Full Restore — replace all local data']])}</div><button data-action="backup-import">Decrypt, Validate & Import</button><p class="tiny muted">On an Interview ID collision, the application asks before import: Replace Existing, Import as Copy, or Cancel. Full Restore requires a Complete Backup and explicit confirmation.</p></section>`;
}
function settingsView() {
  return `<h1>Settings</h1><p class="lead">Private local configuration and security.</p><section class="panel"><h2>Encrypted local vault</h2><p>Application data is stored in this browser’s IndexedDB and encrypted with AES-GCM. The CE Interview database is separate from the Master Interview and OOW Interview PWAs.</p><button class="secondary" data-action="change-pin">Change PIN</button> <button class="danger" data-action="lock">Lock vault</button><div class="notice error">A four-digit PIN is a convenience control, not high-assurance protection. Use a protected device and store encrypted backups securely.</div></section><section class="panel"><h2>Application mode</h2><p>Online-only · GitHub Pages static hosting · Local encrypted IndexedDB · Manual encrypted JSON backup only.</p><p class="tiny muted">Public Question Bank contains approved IDs and question wording only. Private Auditor Guidance is imported separately and stored encrypted in this browser.</p></section>`;
}

function switchQuestion(sectionNumber, id) {
  const section=getSection(state.bank,sectionNumber), question=section?.questions.find(item=>item.id===id);
  if (!question) return notify('Selected question is not in this approved section.',true);
  const current=state.interview.sections[sectionNumber]; if (current.questionId===question.id) return;
  state.interview.sections[sectionNumber]={questionId:question.id,questionText:question.question,questionType:question.question_type,recommendedAnswerTimeSeconds:question.recommended_answer_time_seconds,comment:'',grade:'',selectedAt:new Date().toISOString()};
  state.openedSection=sectionNumber; state.openGuidanceSection=null; queueSave(); render(); notify(`${question.id} selected. Previous comment and evaluation for this section were cleared.`);
}
function openQuestionPicker(sectionNumber) {
  const section=getSection(state.bank,sectionNumber), current=state.interview.sections[sectionNumber];
  $('#questionPickerOverlay')?.remove();
  const overlay=document.createElement('div'); overlay.id='questionPickerOverlay'; overlay.className='modalBackdrop';
  overlay.innerHTML=`<div class="modal questionPicker" role="dialog" aria-modal="true"><div class="row spread"><h2>Choose Question — Competency ${sectionNumber}</h2><button class="secondary" data-picker-close>✕ Close</button></div><p class="muted">${esc(section.section_name)} · 50 owner-approved questions. Select exactly one question for this section.</p><input id="questionPickerSearch" type="search" placeholder="Search by Question ID or full wording…"><p id="pickerCount" class="tiny muted"></p><div id="questionPickerResults" class="questionPickerResults"></div><p class="tiny muted">Selecting a different question clears only this section's comment and evaluation. The approved bank wording and ID are never edited.</p></div>`;
  document.body.appendChild(overlay);
  const search=overlay.querySelector('#questionPickerSearch'), results=overlay.querySelector('#questionPickerResults');
  const update=()=>{
    const terms=search.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches=section.questions.filter(q=>terms.every(term=>(q.id+' '+q.question).toLocaleLowerCase().includes(term)));
    overlay.querySelector('#pickerCount').textContent=`${matches.length} of 50 approved questions`;
    results.innerHTML=matches.length?matches.map(q=>`<button class="questionChoice ${q.id===current.questionId?'isSelected':''}" data-pick-question="${esc(q.id)}"><span class="questionChoiceMeta">${esc(q.id)} · ${questionTypeLabel(q.question_type,sectionNumber)} · ${q.question_type==='knowledge_check'?'15–30 s':'30–60 s'}${q.id===current.questionId?' · CURRENTLY SELECTED':''}</span><span class="questionChoiceText">${esc(q.question)}</span></button>`).join(''):'<p class="muted">No matching questions.</p>';
  };
  search.addEventListener('input',update);
  overlay.addEventListener('click',event=>{
    if(event.target===overlay||event.target.closest('[data-picker-close]')){overlay.remove();return;}
    const pick=event.target.closest('[data-pick-question]'); if(pick){const id=pick.dataset.pickQuestion;overlay.remove();switchQuestion(sectionNumber,id);}
  });
  overlay.addEventListener('keydown',event=>{if(event.key==='Escape')overlay.remove();});
  update(); search.focus();
}

function guidanceFileRecordCount() { return Object.keys(state.guidance || {}).length; }
async function importGuidance() {
  try {
    const file=$('#guidanceFile')?.files?.[0]; if(!file) throw new Error('Select the private Auditor Guidance JSON file.');
    if(file.size>5*1024*1024) throw new Error('Private guidance file must be smaller than 5 MB.');
    const data=JSON.parse(await file.text());
    if(data.format!=='CE-PRIVATE-AUDITOR-GUIDANCE'||data.version!==1||data.bank_id!=='FORM-001-CE-REV2-2027-12'||!Array.isArray(data.records)||data.records.length!==700) throw new Error('Wrong format or expected 700 guidance records.');
    const expectedFields=guidanceFields.map(([key])=>key), incoming={};
    for(const record of data.records){
      const id=record?.question_id, question=state.bank.questionById.get(id);
      if(!question) throw new Error('Unknown or duplicate Question ID: '+id);
      if(incoming[id]) throw new Error('Duplicate Question ID: '+id);
      if(record.question_text!==question.question) throw new Error('Question wording mismatch for '+id);
      const entry={question_id:id,question_text:record.question_text};
      for(const field of expectedFields){if(typeof record[field]!=='string'||!record[field].trim()||record[field].length>12000)throw new Error('Missing/invalid '+field+' for '+id);entry[field]=record[field];}
      incoming[id]=entry;
    }
    if(Object.keys(incoming).length!==700) throw new Error('Guidance import must contain all 700 approved IDs.');
    if(guidanceFileRecordCount()&&!confirm('Replace the existing private guidance library with the validated 700-record file?'))return;
    await vault.set('privateGuidance',incoming); state.guidance=incoming; render(); notify('Imported 700 CE Auditor Guidance records. Stored encrypted in this browser only.');
  } catch(error) { notify('Auditor Guidance import: '+error.message,true); }
}

function download(name, blob) {
  const url=URL.createObjectURL(blob), anchor=document.createElement('a'); anchor.href=url; anchor.download=name; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(()=>URL.revokeObjectURL(url),120000);
}
async function exportBackup() {
  try {
    await flushPendingSave(); const pin=prompt('Enter the current four-digit PIN to encrypt the backup:'); if(pin===null)return;
    if(state.exportMode==='individual'&&!state.interview) throw new Error('Open an interview before exporting an Individual Backup.');
    const backup=await vault.createBackup(pin,state.exportMode,state.interview?.id);
    download(`CE_${state.exportMode}_${dateNow()}.encrypted.json`,new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));
    notify('Encrypted CE backup exported. Store it separately.');
  } catch(error) { notify(error.message,true); }
}
function askConflict(id) {
  return new Promise(resolve=>{
    $('#conflictOverlay')?.remove(); const overlay=document.createElement('div'); overlay.id='conflictOverlay'; overlay.className='modalBackdrop';
    overlay.innerHTML=`<div class="modal"><h2>Interview ID conflict</h2><p>The imported interview <strong>${esc(id)}</strong> already exists in this browser. Choose how to proceed.</p><div class="row"><button data-conflict="replace">Replace Existing</button><button class="secondary" data-conflict="copy">Import as Copy</button><button class="danger" data-conflict="cancel">Cancel</button></div></div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click',event=>{const button=event.target.closest('[data-conflict]');if(!button)return;const result=button.dataset.conflict;overlay.remove();resolve(result);});
  });
}
async function importBackup() {
  try {
    await flushPendingSave(); const file=$('#importFile')?.files?.[0]; if(!file) throw new Error('Select an encrypted JSON backup.');
    if(file.size>30*1024*1024) throw new Error('Encrypted backup must be smaller than 30 MB.');
    const pin=prompt('Enter the PIN used when this backup was exported:'); if(pin===null)return;
    const snapshot=await vault.readBackup(JSON.parse(await file.text()),pin), mode=state.importMode;
    if(mode==='full'&&snapshot.mode!=='complete') throw new Error('Full Restore requires a Complete Backup.');
    let destination={};
    if(mode==='full'){
      if(!confirm('FULL RESTORE replaces all local interviews and private guidance. Continue?'))return;
      if(!confirm('Final confirmation: replace all local CE vault records?'))return;
      destination=structuredClone(snapshot.entries);
    } else {
      destination=(await vault.snapshot()).entries;
      for(const [key,value] of Object.entries(snapshot.entries)){
        if(key.startsWith('interview:')&&destination[key]){
          const choice=await askConflict(key.slice('interview:'.length));
          if(choice==='cancel') throw new Error('Import cancelled. No imported records were written.');
          if(choice==='replace') destination[key]=value;
          if(choice==='copy') { const id=crypto.randomUUID(); destination['interview:'+id]={...structuredClone(value),id,updatedAt:new Date().toISOString()}; }
        } else if(key==='privateGuidance'&&destination[key]) {
          // Preserve current local entries on merge; add IDs that are not present.
          destination[key]={...value,...destination[key]};
        } else if(key==='settings'&&destination[key]) {
          // Preserve the existing local settings during Merge.
        } else destination[key]=value;
      }
    }
    validateSnapshot({schemaVersion:1,bankId:'FORM-001-CE-REV2-2027-12',mode:'complete',entries:destination});
    await vault.writeMany(destination,true); await loadSession(); notify(mode==='full'?'Full Restore completed.':'Backup merged successfully.');
  } catch(error) { notify('Backup import: '+error.message,true); }
}
async function changePin() {
  const oldPin=prompt('Current four-digit PIN:'); if(oldPin===null)return;
  const newPin=prompt('New four-digit PIN:'); if(newPin===null)return;
  if(!confirm('Change PIN and re-encrypt all local CE records? Existing encrypted backups will still require the former PIN.'))return;
  try { await vault.changePin(oldPin,newPin); notify('PIN changed. Local vault re-encrypted.'); }
  catch(error) { notify(error.message,true); }
}
async function toggleStatus() {
  if(!state.interview)return;
  state.interview.status=state.interview.status==='Completed'?'Draft':'Completed';
  await flushPendingSave(); render(); notify(`Interview status: ${state.interview.status}. Completed interviews remain editable.`);
}

function openPrintDialog() {
  if(!state.interview)return;
  flushPendingSave().then(()=>{
    state.modal='print'; state.pdfAnnex=false; state.pdfFilename=fileName(state.interview); renderPrintModal(); refreshPDF();
  }).catch(error=>notify('Cannot prepare PDF: '+error.message,true));
}
function renderPrintModal() {
  $('#printOverlay')?.remove(); const overlay=document.createElement('div'); overlay.id='printOverlay'; overlay.className='modalBackdrop';
  overlay.innerHTML=`<div class="modal"><div class="row spread"><h2>Official PDF Preview</h2><button class="secondary" data-modal-action="close">✕ Close</button></div>
    <p class="tiny muted">Form 001 CE Rev.2 / Dec.2027 · Original two-page layout retained.</p>
    <div class="field"><label>PDF filename</label><input id="pdfFileName" value="${esc(state.pdfFilename)}"></div>
    <label class="checkline" style="margin:12px 0"><input id="annexToggle" type="checkbox"> Include Detailed Interview Annex — 14 selected questions (off by default)</label>
    <div id="pdfValidation" class="notice">Preparing PDF…</div><iframe id="pdfView" class="pdfFrame" title="Official CE interview PDF preview"></iframe>
    <div class="row" style="margin-top:12px"><button id="printAction" data-modal-action="print" disabled>Print</button><button id="savePdfAction" data-modal-action="save" disabled>Save PDF</button><button class="secondary" data-modal-action="refresh">Refresh Preview</button></div>
    <p class="tiny muted">The two-page Form 001 CE Rev.2 structure is retained. Long Experience Assessment remarks, inspection comments, Questionnaire comments and Remarks are moved verbatim to continuation pages. Auditor Guidance is excluded from the PDF and Annex.</p></div>`;
  document.body.appendChild(overlay);
  overlay.querySelector('#pdfFileName').addEventListener('change',event=>state.pdfFilename=event.target.value);
  overlay.querySelector('#annexToggle').addEventListener('change',async event=>{state.pdfAnnex=event.target.checked;await refreshPDF();});
  overlay.addEventListener('click',event=>{
    const action=event.target.closest('[data-modal-action]')?.dataset.modalAction; if(!action)return;
    if(action==='close')closePrintModal(); if(action==='refresh')refreshPDF(); if(action==='save')savePDF(); if(action==='print')printPDF();
  });
}
function closePrintModal() {
  state.pdfTicket++; if(state.pdfUrl)URL.revokeObjectURL(state.pdfUrl); state.pdfUrl=null; state.pdfBlob=null; state.modal=null; $('#printOverlay')?.remove();
}
async function refreshPDF() {
  const box=$('#pdfValidation'), print=$('#printAction'), save=$('#savePdfAction'), frame=$('#pdfView'); if(!box||!frame)return;
  const ticket=++state.pdfTicket, annex=state.pdfAnnex, record=structuredClone(state.interview);
  print.disabled=save.disabled=true; box.className='notice'; box.textContent='Checking original form cells and generating PDF…'; frame.removeAttribute('src');
  if(state.pdfUrl)URL.revokeObjectURL(state.pdfUrl); state.pdfUrl=null; state.pdfBlob=null;
  try {
    const blob=await buildPDF(record,{annex,sections:state.bank.sections,signatureDataUrl:''});
    if(ticket!==state.pdfTicket||!box.isConnected)return;
    state.pdfBlob=blob; state.pdfUrl=URL.createObjectURL(blob); frame.src=state.pdfUrl;
    const details=[];
    if(blob.experienceContinuationCount)details.push(`${blob.experienceContinuationCount} Experience Assessment remarks`);
    if(blob.inspectionContinuationCount)details.push(`${blob.inspectionContinuationCount} inspection comments`);
    if(blob.questionnaireContinuationCount)details.push(`${blob.questionnaireContinuationCount} Questionnaire comments`);
    if(blob.remarksContinuationCount)details.push('C. Remarks');
    box.className='notice good'; box.textContent='PDF ready. Original two-page Rev.2 form retained.'+(details.length?' Continuation pages added: '+details.join(', ')+'.':' All entries fit in original cells.')+(annex?` Detailed Annex: ${blob.annexPages} page(s).`:'');
    print.disabled=save.disabled=false;
  } catch(error) {
    if(ticket!==state.pdfTicket||!box.isConnected)return;
    box.className='notice error'; box.textContent='PDF NOT READY: '+error.message+' Return to the identified field and shorten the text. Print and Save are disabled.'; notify('PDF validation: '+error.message,true);
  }
}
function savePDF() {
  if(!state.pdfBlob)return; let name=($('#pdfFileName')?.value||state.pdfFilename).trim().replace(/[\\/:*?"<>|]/g,'_');
  if(!name.toLowerCase().endsWith('.pdf'))name+='.pdf'; download(name,state.pdfBlob);
}
function printPDF() {
  if(!state.pdfBlob||!state.pdfUrl)return;
  try { const frame=$('#pdfView'); frame.contentWindow.focus(); frame.contentWindow.print(); }
  catch { window.open(state.pdfUrl,'_blank','noopener'); }
}

async function onAction(action) {
  if(action==='new') {
    if(state.interview) await flushPendingSave();
    state.interview=newInterview(); state.tab='candidate'; state.openedSection=1;
    await saveInterview(); render(); notify('New interview created. One approved question was randomly selected in each of the 14 competencies.');
  }
  if(action==='toggle-status') await toggleStatus();
  if(action==='print') openPrintDialog();
  if(action==='guidance-import') await importGuidance();
  if(action==='backup-export') await exportBackup();
  if(action==='backup-import') await importBackup();
  if(action==='change-pin') await changePin();
   
  if(action==='lock') { await flushPendingSave(); vault.lock(); state.interview=null; state.guidance={}; state.settings={signatureDataUrl:''}; renderLogin(); }
}

app.addEventListener('submit',async event=>{
  if(event.target.id!=='authForm')return;
  event.preventDefault(); const form=event.target, pin=form.elements.pin.value;
  try {
    if(!state.hasVault){ if(pin!==form.elements.pin2.value)throw new Error('PIN confirmation does not match.'); await vault.setup(pin); state.hasVault=true; }
    else await vault.unlock(pin);
    await loadSession(); notify('CE encrypted vault unlocked.');
  } catch(error) { notify(error.message,true); }
});
app.addEventListener('click',async event=>{
  let node=event.target.closest('[data-action]'); if(node){event.preventDefault();await onAction(node.dataset.action);return;}
  node=event.target.closest('[data-tab]'); if(node){await flushPendingSave();state.tab=node.dataset.tab;render();return;}
  node=event.target.closest('[data-open]'); if(node){await flushPendingSave();const record=await vault.get('interview:'+node.dataset.open);if(record){state.interview=record;state.tab='candidate';state.openedSection=1;render();}return;}
  node=event.target.closest('[data-expand]'); if(node){const n=Number(node.dataset.expand);state.openedSection=state.openedSection===n?null:n;state.openGuidanceSection=null;render();return;}
  node=event.target.closest('[data-reroll]'); if(node){const n=Number(node.dataset.reroll),section=getSection(state.bank,n),old=state.interview.sections[n].questionId,q=randomQuestion(section,old);if(q)switchQuestion(n,q.id);return;}
  node=event.target.closest('[data-guidance-toggle]'); if(node){const n=Number(node.dataset.guidanceToggle);state.openGuidanceSection=state.openGuidanceSection===n?null:n;render();return;}
  node=event.target.closest('[data-question-picker]'); if(node){openQuestionPicker(Number(node.dataset.questionPicker));return;}
});
app.addEventListener('keydown',event=>{
  const node=event.target.closest('[data-expand]'); if(node&&(event.key==='Enter'||event.key===' ')){event.preventDefault();const n=Number(node.dataset.expand);state.openedSection=state.openedSection===n?null:n;render();}
});
app.addEventListener('input',event=>{
  const element=event.target, path=element.dataset.path;
  if(path){
    if(path==='@bankSection')return;
    if(path.startsWith('@'))return;
    if(!state.interview)return;
    setPath(state.interview,path,element.value); queueSave();
    if(path.startsWith('sections.')) updateQuestionnaireIndicators();
  }
  if(element.id==='bankSearch'){
    const section=getSection(state.bank,state.bankSection),terms=element.value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    const filtered=section.questions.filter(q=>terms.every(term=>(q.id+' '+q.question).toLocaleLowerCase().includes(term)));
    const list=$('#bankQuestionList'); if(list)list.innerHTML=renderBankQuestions(filtered);
  }
});
app.addEventListener('change',async event=>{
  const element=event.target;
  if(element.dataset.inspectionYes!==undefined||element.dataset.inspectionNo!==undefined){
    if(!state.interview)return;
    const index=Number(element.dataset.inspectionYes??element.dataset.inspectionNo),row=state.interview.inspectionExperience[index];
    if(element.dataset.inspectionYes!==undefined){row.yes=element.checked;if(element.checked)row.no=false;}
    else{row.no=element.checked;if(element.checked)row.yes=false;}
    queueSave();render();return;
  }
  const path=element.dataset.path;
  if(path==='@bankSection'){state.bankSection=Number(element.value);render();return;}
  if(path==='@exportMode'){state.exportMode=element.value;return;}
  if(path==='@importMode'){state.importMode=element.value;return;}
  if(path&&!path.startsWith('@')&&state.interview){setPath(state.interview,path,element.value);queueSave();if(path.startsWith('sections.'))updateQuestionnaireIndicators();}
});
function updateQuestionnaireIndicators(){
  if(state.tab!=='questionnaire'||!state.interview)return;
  const total=completedSections(), metric=$('.content .metric strong'); if(metric)metric.textContent=`${total} / 14`;
  for(const section of state.bank.sections){const head=document.querySelector(`[data-expand="${section.section_number}"]`),pill=head?.querySelector('.badge');if(!pill)continue;const status=statusOf(state.interview.sections[section.section_number]);pill.textContent=status;pill.className='badge '+(status==='Complete'?'complete':status==='Partial'?'partial':'missing');}
}
const offline=$('#connection');
function onlineState(){
  offline?.classList.toggle('hidden',navigator.onLine);
  if(!navigator.onLine){app.style.pointerEvents='none';app.style.opacity='.5';}
  else{app.style.pointerEvents='auto';app.style.opacity='1';}
}
window.addEventListener('online',onlineState);window.addEventListener('offline',onlineState);
document.addEventListener('visibilitychange',()=>{if(document.hidden&&vault.unlocked&&state.interview)flushPendingSave().catch(()=>{});});

async function init(){
  try {
    state.bank=await loadQuestionBank();
    state.hasVault=await vault.connect();
    render(); onlineState();
    if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('./sw.js').catch(()=>{});
  } catch(error) {
    app.innerHTML=`<main class="loginOuter"><div class="loginPanel"><h1>CE Interview startup error</h1><p>${esc(error.message)}</p><p class="muted">Online connection and HTTPS are required. Verify the complete deployment folder on GitHub Pages.</p></div></main>`;
  }
}
init();

/** CE Interview PWA — read-only owner-approved question bank loader.
 * Public payload intentionally excludes private Auditor Guidance.
 */
const BANK_URL = './question-bank.json';
function assert(ok, message) { if (!ok) throw new Error('Question Bank validation: ' + message); }
export async function loadQuestionBank() {
  const response = await fetch(BANK_URL, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Cannot load approved CE Question Bank (${response.status})`);
  const bank = await response.json();
  assert(bank?.schema_name === 'ce_interview_public_question_bank', 'wrong schema name');
  assert(bank.schema_version === '1.0.0', 'unsupported schema version');
  assert(bank.bank_id === 'FORM-001-CE-REV2-2027-12', 'wrong source form / revision');
  assert(Array.isArray(bank.sections) && bank.sections.length === 14, 'expected 14 competencies');
  const ids = new Set(); let total = 0;
  for (let i=0;i<bank.sections.length;i++) {
    const section=bank.sections[i], n=i+1;
    assert(section.section_number===n, `competency order mismatch at ${n}`);
    assert(section.approval_status==='owner_approved' && section.active===true, `competency ${n} is not approved/active`);
    assert(Array.isArray(section.questions)&&section.questions.length===50, `competency ${n} must contain 50 questions`);
    let knowledge=0, scenario=0;
    for (const q of section.questions) {
      assert(q&&typeof q.id==='string'&&new RegExp(`^CE-${String(n).padStart(2,'0')}\\.\\d{2}$`).test(q.id),`invalid immutable ID in competency ${n}`);
      assert(!ids.has(q.id),`duplicate immutable ID ${q.id}`); ids.add(q.id);
      assert(q.status==='approved'&&q.active===true,`${q.id} is not approved/active`);
      assert(typeof q.question==='string'&&q.question.trim().length>=10,`missing wording for ${q.id}`);
      assert(['knowledge_check','scenario_based'].includes(q.question_type),`invalid question type for ${q.id}`);
      if(q.question_type==='knowledge_check')knowledge++;else scenario++;
    }
    if(n===1) assert(knowledge===50&&scenario===0,'competency 01 must contain 50 Knowledge Check questions');
    else assert(knowledge===25&&scenario===25,`competency ${n} must contain 25 Knowledge Check + 25 Scenario-Based questions`);
    total+=section.questions.length;
  }
  assert(ids.size===700&&total===700&&bank.total_questions===700,'expected 700 unique approved questions');
  bank.questionById=new Map(bank.sections.flatMap(s=>s.questions.map(q=>[q.id,q])));
  return bank;
}
export function getSection(bank,n){return bank.sections.find(s=>s.section_number===Number(n));}
export function getEligibleQuestions(section){return(section?.questions||[]).filter(q=>q.status==='approved'&&q.active===true);}
export function randomQuestion(section,excludeId=''){const pool=getEligibleQuestions(section).filter(q=>q.id!==excludeId);return pool.length?pool[Math.floor(Math.random()*pool.length)]:null;}

// Dependency-free PDF renderer for the two-page Form 001 CE Rev.2 / Dec.2027.
// Original revised form pages are retained as raster backgrounds. User data is
// overlaid in the form cells; long narrative text moves to continuation pages.
// Private Auditor Guidance is never printed.
const W = 595.304, H = 841.89;
const enc = new TextEncoder();
const cp1252 = new Map([[0x20ac,128],[0x201a,130],[0x0192,131],[0x201e,132],[0x2026,133],[0x2020,134],[0x2021,135],[0x02c6,136],[0x2030,137],[0x0160,138],[0x2039,139],[0x0152,140],[0x017d,142],[0x2018,145],[0x2019,146],[0x201c,147],[0x201d,148],[0x2022,149],[0x2013,150],[0x2014,151],[0x02dc,152],[0x2122,153],[0x0161,154],[0x203a,155],[0x0153,156],[0x017e,158],[0x0178,159]]);
function isWinAnsi(value) { for (const ch of String(value ?? '')) { const n = ch.codePointAt(0); if (n === 10 || n === 13 || n === 9) continue; if ((n >= 32 && n <= 126) || (n >= 160 && n <= 255) || cp1252.has(n)) continue; return false; } return true; }
const canvasFont = (size, bold = false, family = 'serif') => `${bold ? 'bold ' : ''}${size}px ${family === 'sans' ? 'Arial, "Liberation Sans", "DejaVu Sans", sans-serif' : '"Times New Roman", "Liberation Serif", "DejaVu Serif", serif'}`;
function pdfString(value) { let out = ''; for (const ch of String(value ?? '')) { const n = ch.codePointAt(0); if (n === 10) { out += '\\n'; continue; } if (n === 13) continue; if (n === 9) { out += ' '; continue; } if (n === 40 || n === 41 || n === 92) { out += '\\' + ch; continue; } if (n > 126) out += '\\' + (cp1252.get(n) || n).toString(8).padStart(3, '0'); else out += ch; } return '(' + out + ')'; }
function bytes(data) { return data instanceof Uint8Array ? data : enc.encode(data); }
function join(items) { const length = items.reduce((sum, item) => sum + bytes(item).length, 0), out = new Uint8Array(length); let offset = 0; for (const item of items) { const value = bytes(item); out.set(value, offset); offset += value.length; } return out; }
function wrap(value, width, size = 9, bold = false, family = 'serif') {
  const canvas = wrap.canvas || (wrap.canvas = document.createElement('canvas'));
  const ctx = canvas.getContext('2d'); ctx.font = canvasFont(size, bold, family);
  const lines = [];
  for (const paragraph of String(value ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/u).filter(Boolean)) {
      if (ctx.measureText(word).width > width + .8) throw new Error('A word is too long for the original PDF cell: ' + word.slice(0, 45));
      const next = line ? line + ' ' + word : word;
      if (line && ctx.measureText(next).width > width) { lines.push(line); line = word; } else line = next;
    }
    lines.push(line);
  }
  return lines;
}
class PDF {
  constructor() {
    this.objects = [null]; this.pages = [];
    this.font = this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>');
    this.bold = this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>');
    this.sans = this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    this.sansBold = this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    this.catalog = this.add(null); this.pagesRoot = this.add(null);
  }
  add(value) { this.objects.push(value); return this.objects.length - 1; }
  set(id, value) { this.objects[id] = value; }
  stream(source, dictionary = '') { const data = bytes(source); return this.add(join([`<< /Length ${data.length} ${dictionary} >>\nstream\n`, data, '\nendstream'])); }
  image(jpeg, width, height) { return this.stream(jpeg, `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`); }
  async softMaskImage(color, alpha, width, height, colorSpace) {
    const pixels = await compressedBytes(color), mask = await compressedBytes(alpha);
    const smask = this.stream(mask.data, `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 ${mask.deflated ? '/Filter /FlateDecode' : ''}`);
    return this.stream(pixels.data, `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /${colorSpace} /BitsPerComponent 8 /SMask ${smask} 0 R ${pixels.deflated ? '/Filter /FlateDecode' : ''}`);
  }
  async unicodeMask(alpha, width, height) { return this.softMaskImage(new Uint8Array(width * height), alpha, width, height, 'DeviceGray'); }
  page(background, commands, images = {}) {
    const content = this.stream(commands.join('\n'));
    const xobjects = Object.entries({ Im0: background, ...images }).map(([name, id]) => `/${name} ${id} 0 R`).join(' ');
    const id = this.add(`<< /Type /Page /Parent ${this.pagesRoot} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${this.font} 0 R /F2 ${this.bold} 0 R /F3 ${this.sans} 0 R /F4 ${this.sansBold} 0 R >> /XObject << ${xobjects} >> >> /Contents ${content} 0 R >>`);
    this.pages.push(id);
  }
  finish() {
    this.set(this.pagesRoot, `<< /Type /Pages /Count ${this.pages.length} /Kids [${this.pages.map(id => `${id} 0 R`).join(' ')}] >>`);
    this.set(this.catalog, `<< /Type /Catalog /Pages ${this.pagesRoot} 0 R >>`);
    const chunks = ['%PDF-1.4\n%\xD3\xD4\xD5\xD6\n'], offsets = [0]; let length = bytes(chunks[0]).length;
    for (let i = 1; i < this.objects.length; i++) { const head = `${i} 0 obj\n`, body = bytes(this.objects[i]), tail = '\nendobj\n'; offsets.push(length); chunks.push(head, body, tail); length += bytes(head).length + body.length + bytes(tail).length; }
    const start = length; chunks.push(`xref\n0 ${this.objects.length}\n0000000000 65535 f \n`);
    for (let i = 1; i < this.objects.length; i++) chunks.push(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
    chunks.push(`trailer\n<< /Size ${this.objects.length} /Root ${this.catalog} 0 R >>\nstartxref\n${start}\n%%EOF\n`);
    return new Blob(chunks, { type: 'application/pdf' });
  }
}
const layout = (x, yTop, size, value, bold = false, family = 'serif') => isWinAnsi(value)
  ? `BT /${family === 'sans' ? (bold ? 'F4' : 'F3') : (bold ? 'F2' : 'F1')} ${size} Tf 1 0 0 1 ${x.toFixed(1)} ${(H - yTop - size).toFixed(1)} Tm ${pdfString(value)} Tj ET`
  : { kind: 'unicodeLine', x, yTop, size, value: String(value), bold, family };
async function compressedBytes(data) {
  if (typeof CompressionStream === 'function') { const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate')); return { data: new Uint8Array(await new Response(stream).arrayBuffer()), deflated: true }; }
  return { data, deflated: false };
}
function renderUnicodeLine(value, size, bold, family = 'serif') {
  const scale = 3, pad = 3, canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Browser Canvas 2D is required for Unicode PDF text');
  ctx.font = canvasFont(size * scale, bold, family); const metrics = ctx.measureText(value);
  const asc = Math.max(1, Math.ceil(metrics.actualBoundingBoxAscent || size * scale * .88));
  const desc = Math.max(1, Math.ceil(metrics.actualBoundingBoxDescent || size * scale * .28));
  canvas.width = Math.max(1, Math.ceil(metrics.width) + pad * 2 + 3); canvas.height = asc + desc + pad * 2;
  const c = canvas.getContext('2d', { willReadFrequently: true }); c.clearRect(0, 0, canvas.width, canvas.height); c.font = canvasFont(size * scale, bold, family); c.textBaseline = 'alphabetic'; c.fillStyle = '#000';
  const baseline = pad + asc; c.fillText(value, pad, baseline); const rgba = c.getImageData(0, 0, canvas.width, canvas.height).data;
  const alpha = new Uint8Array(canvas.width * canvas.height); for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
  return { alpha, width: canvas.width, height: canvas.height, scale, baseline, pad };
}
async function prepareText(pdf, commands, images = {}) {
  const ready = [], outImages = { ...images }; let n = 0;
  for (const command of commands) {
    if (command?.kind === 'unicodeLine') {
      const bitmap = renderUnicodeLine(command.value, command.size, command.bold, command.family), name = 'ImUni' + (++n);
      outImages[name] = await pdf.unicodeMask(bitmap.alpha, bitmap.width, bitmap.height);
      ready.push(imagePlacement(name, command.x - bitmap.pad / bitmap.scale, command.yTop + command.size - bitmap.baseline / bitmap.scale, bitmap.width / bitmap.scale, bitmap.height / bitmap.scale));
    } else ready.push(command);
  }
  return { commands: ready, images: outImages };
}
const imagePlacement = (name, x, yTop, width, height) => `q ${width} 0 0 ${height} ${x} ${(H - yTop - height).toFixed(1)} cm /${name} Do Q`;
const line = (x1, y1, x2, y2) => `${x1} ${(H - y1).toFixed(1)} m ${x2} ${(H - y2).toFixed(1)} l S`;
async function loadJpg(url) {
  const response = await fetch(url, { cache: 'no-store' }); if (!response.ok) throw new Error('Missing original CE form background: ' + url);
  const data = new Uint8Array(await response.arrayBuffer()), image = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }));
  return { data, width: image.width, height: image.height };
}
function cell(commands, value, x, y, width, height, label, options = {}) {
  const content = String(value ?? '').trim(); if (!content) return;
  const pad = options.pad ?? 1.1, size = options.size ?? 8.6, lineHeight = options.lineHeight ?? size + 1.4;
  const lines = wrap(content, width - pad * 2, size, !!options.bold, options.family || 'serif');
  const available = Math.floor((height - pad * 2) / lineHeight);
  if (lines.length > available) throw new Error(`${label}: text exceeds the fixed original PDF cell (${lines.length} lines, available ${available}).`);
  lines.forEach((text, index) => commands.push(layout(x + pad, y + pad + index * lineHeight, size, text, !!options.bold, options.family || 'serif')));
}
function fitOrContinue(commands, value, x, y, width, height, label, overflow, meta, options = {}) {
  try { cell(commands, value, x, y, width, height, label, options); }
  catch (error) {
    if (!/text exceeds the fixed original PDF cell|A word is too long/.test(error.message || '')) throw error;
    overflow.push({ ...meta, text: String(meta.continuationText ?? value ?? '').trim() });
    const pointer = meta.grade ? 'Continued — ' + meta.grade : 'See continuation';
    cell(commands, pointer, x, y, width, height, label + ' pointer', { ...options, size: Math.min(options.size || 8.6, 7.7), lineHeight: 8.8 });
  }
}
function formatReply(section) {
  const comment = String(section?.comment || '').trim(), grade = String(section?.grade || '').trim();
  return grade ? (comment ? `${comment} — ${grade}` : grade) : comment;
}
const EXPERIENCE_ROWS = [
  { title: 'Ship Type Experience', top: 355.2, bottom: 372.0 },
  { title: 'Trading Area Experience', top: 372.0, bottom: 405.6 },
  { title: '2 Stroke / 4 Stroke Experience', top: 405.6, bottom: 438.6 },
  { title: 'Main Engine Experience', top: 438.6, bottom: 471.6 },
  { title: 'Auxiliary Engine Experience', top: 471.6, bottom: 504.6 }
];
const INSPECTION_ROWS = [
  [593.4,610.2],[610.2,626.4],[626.4,643.2],[643.2,659.4],
  [659.4,705.6],[705.6,736.2],[736.2,753.0]
];
const QUESTION_ROWS = [
  [126.6,151.2],[151.2,168.0],[168.0,184.8],[184.8,226.8],
  [226.8,243.6],[243.6,260.4],[260.4,277.2],[277.2,294.0],
  [294.0,320.4],[320.4,337.2],[337.2,354.0],[354.0,381.0],
  [381.0,406.2],[406.2,423.0]
];
function basePages(interview, experienceOverflow, inspectionOverflow, replyOverflow, remarksOverflow) {
  const pages=[[],[]], candidate=interview.candidate||{}, contracts=interview.contracts||[], experience=interview.experienceAssessment||[], inspections=interview.inspectionExperience||[], sections=interview.sections||{}, interviewer=interview.interviewer||{};
  // Page 1 — candidate details and last three contracts.
  cell(pages[0],candidate.date,87,111.0,216,16.0,'Candidate date',{size:9.5});
  cell(pages[0],candidate.vessel,307,111.0,244,16.0,'Vessel',{size:9.5});
  cell(pages[0],[candidate.rank,candidate.name].filter(Boolean).join(' / '),307,128.0,244,16.0,'Rank / Name',{size:9.0});
  cell(pages[0],candidate.idNumber,307,145.8,244,15.0,'ID number',{size:9.0});
  const contractRows=[[241.2,258.0],[258.0,274.8],[274.8,291.6]];
  contracts.forEach((row,index)=>{const [top,bottom]=contractRows[index];
    cell(pages[0],row.company,87,top+.2,109,bottom-top-.4,`Contract ${index+1} company`,{size:7.7,lineHeight:8.6,pad:.8});
    cell(pages[0],row.vessel,200,top+.2,159,bottom-top-.4,`Contract ${index+1} vessel / engine`,{size:7.7,lineHeight:8.6,pad:.8});
    cell(pages[0],row.rankPeriod,363,top+.2,188,bottom-top-.4,`Contract ${index+1} rank / period`,{size:7.7,lineHeight:8.6,pad:.8});
  });
  // A. Experience Assessment — manual narrative in five original rows.
  EXPERIENCE_ROWS.forEach((row,index)=>fitOrContinue(pages[0],experience[index]?.remarks,242.0,row.top+.2,309.5,row.bottom-row.top-.4,`Experience Assessment ${row.title}`,experienceOverflow,{sectionNumber:index+1,title:row.title,type:'experience'},{size:8.0,lineHeight:8.8,pad:.8}));
  // B. Internal / External / Other Experience — Yes / No and manual comments.
  INSPECTION_ROWS.forEach(([top,bottom],index)=>{
    const row=inspections[index]||{};
    if(row.yes)pages[0].push(layout(280.0,(top+bottom)/2-4,9.0,'X',true,'sans'));
    if(row.no)pages[0].push(layout(322.0,(top+bottom)/2-4,9.0,'X',true,'sans'));
    fitOrContinue(pages[0],row.comments,350.0,top+.2,201.5,bottom-top-.4,`Inspection experience ${index+1}`,inspectionOverflow,{sectionNumber:index+1,title:['Paris MOU / Tokyo MOU','USCG','RightShip','Classification attendance','Dry Dock experience','Newbuilding delivery','Multinational crew'][index],type:'inspection'},{size:7.8,lineHeight:8.6,pad:.8});
  });
  // Page 2 — Questionnaire comments and manual grades.
  for(let n=1;n<=14;n++){
    const [top,bottom]=QUESTION_ROWS[n-1],row=sections[n]||{},name=interview.sectionNames?.[n]||`Competency ${n}`;
    fitOrContinue(pages[1],formatReply(row),433.0,top+.2,118.5,bottom-top-.4,`Questionnaire competency ${n}`,replyOverflow,{sectionNumber:n,title:name,grade:row.grade,continuationText:row.comment,type:'reply'},{size:7.4,lineHeight:8.2,pad:.7});
  }
  // B. Conclusion — manual assessment comments and YES / NO only.
  const overall=String(interview.overallAssessmentComments||'').trim();
  if(overall){
    try{cell(pages[1],overall,88,473.0,463.0,14.0,'Overall assessment comments',{size:8.0,lineHeight:8.8,pad:.8});}
    catch(error){if(!/text exceeds the fixed original PDF cell|A word is too long/.test(error.message||''))throw error;remarksOverflow.push({title:'Overall Assessment Comments',text:overall,type:'remarks'});cell(pages[1],'See continuation',88,473.0,463.0,14.0,'Overall assessment continuation pointer',{size:7.5,lineHeight:8.0,pad:.8});}
  }
  if(interview.acceptable==='yes')pages[1].push(layout(315,489.0,8.5,'YES',true,'sans'));
  if(interview.acceptable==='no')pages[1].push(layout(315,489.0,8.5,'NO',true,'sans'));
  // C. Remarks — manual text only.
  const remarks=String(interview.remarks||'').trim();
  if(remarks){
    try{cell(pages[1],remarks,87,555.0,465.0,33.0,'C. Remarks',{size:8.0,lineHeight:8.8,pad:1.0});}
    catch(error){if(!/text exceeds the fixed original PDF cell|A word is too long/.test(error.message||''))throw error;remarksOverflow.push({title:'C. REMARKS (Positive or Negative Aspects of Interview)',text:remarks,type:'remarks'});cell(pages[1],'See C. Remarks continuation',87,555.0,465.0,33.0,'Remarks continuation pointer',{size:8.0,lineHeight:8.8,pad:1.0});}
  }
  // Interview date is repeated in the footer table's Date cell.
  if(candidate.date)pages[1].push(layout(123,618.0,7.0,candidate.date,false,'sans'));
  // Interview method checkboxes and the four-category purpose value.
  const methodY={office:641.0,camera:667.0,telephone:684.0};
  if(methodY[interview.method])pages[1].push(layout(144,methodY[interview.method],9.0,'X',true,'sans'));
  const purposeLabels={ce_initial:'Chief Engineer — Initial Interview',se_initial:'Second Engineer — Initial Interview',promotion_se:'Promotion to Second Engineer',promotion_ce:'Promotion to Chief Engineer'};
  cell(pages[1],purposeLabels[interview.purpose]||'',207,632.0,172,26.0,'Purpose of interview',{size:7.8,lineHeight:8.7,pad:.8});
  cell(pages[1],interviewer.name,388,632.0,162,28.0,'Completed by name',{size:8.0,lineHeight:8.8,pad:.8});
  cell(pages[1],interviewer.position,388,664.0,162,13.0,'Completed by position',{size:7.8,lineHeight:8.5,pad:.8});
  cell(pages[1],interviewer.date,388,680.0,162,13.0,'Completed by date',{size:8.0,lineHeight:8.8,pad:.8});
  return pages;
}
function wrapContinuation(value,width,size=9.5,bold=false,family='sans'){
  const canvas=wrap.canvas||(wrap.canvas=document.createElement('canvas')),ctx=canvas.getContext('2d');ctx.font=canvasFont(size,bold,family);const result=[];
  for(const paragraph of String(value??'').replace(/\r\n?/g,'\n').split('\n')){let line='';for(const word of paragraph.split(/\s+/u).filter(Boolean)){let parts=[word];if(ctx.measureText(word).width>width-.5){parts=[];let part='';for(const ch of Array.from(word)){if(part&&ctx.measureText(part+ch).width>width-.5){parts.push(part);part=ch;}else part+=ch;}if(part)parts.push(part);}for(const part of parts){const next=line?line+' '+part:part;if(line&&ctx.measureText(next).width>width-.5){result.push(line);line=part;}else line=next;}}result.push(line);}return result;
}
function continuationPages(records,kind,firstPage){
  if(!records.length)return[];const title=kind==='experience'?'A. EXPERIENCE ASSESSMENT — REMARKS CONTINUATION':kind==='inspection'?'B. INTERNAL / EXTERNAL EXPERIENCE — COMMENTS CONTINUATION':kind==='reply'?'A. QUESTIONNAIRE — COMMENTS CONTINUATION':'B. CONCLUSION / C. REMARKS — CONTINUATION';
  const pages=[];let commands=[],y=125,pageNumber=firstPage;
  const begin=()=>{commands=[layout(86,66,14,title,true,'sans'),layout(86,88,9,'Form 001 CE Rev.2 / Dec.2027 — full text preserved'),line(85,108,553,108)];y=124;};
  const finish=()=>{commands.push(line(85,767,553,767),layout(85,779,8,'Form 001 CE - Rev.2 / Dec.2027'),layout(545,780,8,String(pageNumber++)));pages.push(commands);};
  begin();
  for(const record of records){const heading=`${record.sectionNumber?record.sectionNumber+'. ':''}${record.title||'Remarks'}`,headingLines=wrapContinuation(heading,460,10,true,'sans');if(y+headingLines.length*13+30>740){finish();begin();}headingLines.forEach(text=>{commands.push(layout(88,y,10,text,true,'sans'));y+=13;});if(record.grade){commands.push(layout(88,y,9,'Evaluation: '+record.grade,false,'sans'));y+=16;}const lines=wrapContinuation(record.text,460,9.5,false,'sans');for(const text of lines){if(y+13>740){finish();begin();commands.push(layout(88,y,10,heading+' (continued)',true,'sans'));y+=15;if(record.grade){commands.push(layout(88,y,9,'Evaluation: '+record.grade,false,'sans'));y+=16;}}if(text)commands.push(layout(88,y,9.5,text,false,'sans'));y+=13;}y+=12;}
  finish();return pages;
}
function annexPages(interview,bankSections,firstPage){
  const records=bankSections.map(section=>({section,selected:interview.sections?.[section.section_number]}));
  if(records.some(item=>!item.selected?.questionId||!item.selected?.questionText))throw new Error('Detailed Annex requires one selected question in all 14 competencies.');
  const pages=[];let commands=[],y=136,pageNumber=firstPage;
  const begin=()=>{commands=[layout(86,66,14,'DETAILED INTERVIEW ANNEX',true,'sans'),layout(86,88,9,'14 selected questions — Form 001 CE Rev.2 / Dec.2027'),layout(88,115,9,'No.',true,'sans'),layout(134,115,9,'Competency',true,'sans'),layout(320,115,9,'Selected Question (ID and full wording)',true,'sans'),line(85,132,553,132)];y=137;};
  const finish=()=>{commands.push(line(85,767,553,767),layout(85,779,8,'Form 001 CE - Rev.2 / Dec.2027'),layout(545,780,8,String(pageNumber++)));pages.push(commands);};
  begin();for(const item of records){const sec=item.section,selected=item.selected,titleLines=wrapContinuation(sec.section_name,178,8.5,false,'sans'),questionLines=wrapContinuation(`${selected.questionId} — ${selected.questionText}`,224,8.5,false,'sans'),height=Math.max(titleLines.length,questionLines.length)*11+10;if(y+height>742){finish();begin();}commands.push(layout(90,y+3,8.5,String(sec.section_number),false,'sans'));titleLines.forEach((text,index)=>commands.push(layout(134,y+3+index*11,8.5,text,false,'sans')));questionLines.forEach((text,index)=>commands.push(layout(320,y+3+index*11,8.5,text,false,'sans')));commands.push(line(85,y+height,553,y+height));y+=height;}finish();return pages;
}
export async function buildPDF(interview,options={}){
  const pdf=new PDF(),backgrounds=await Promise.all([1,2].map(n=>loadJpg(`./assets/form-${n}.jpg`)));
  const experienceOverflow=[],inspectionOverflow=[],replyOverflow=[],remarksOverflow=[];
  const printData={...interview,sectionNames:Object.fromEntries((options.sections||[]).map(section=>[section.section_number,section.section_name]))};
  const commands=basePages(printData,experienceOverflow,inspectionOverflow,replyOverflow,remarksOverflow);
  for(let index=0;index<backgrounds.length;index++){const background=backgrounds[index],object=pdf.image(background.data,background.width,background.height),prepared=await prepareText(pdf,[imagePlacement('Im0',0,0,W,H),...commands[index]],{});pdf.page(object,prepared.commands,prepared.images);}
  let nextPage=3,experienceContinuationPages=0,inspectionContinuationPages=0,replyContinuationPages=0,remarksContinuationPagesCount=0,annexPageCount=0;
  const white=await loadJpg('./assets/white-page.jpg'),whiteObject=pdf.image(white.data,white.width,white.height),logo=await loadJpg('./assets/annex-logo.jpg'),logoObject=pdf.image(logo.data,logo.width,logo.height);
  const addPages=async pages=>{for(const page of pages){const prepared=await prepareText(pdf,[imagePlacement('ImLogo',491,12,64,57),...page],{ImLogo:logoObject});pdf.page(whiteObject,prepared.commands,prepared.images);}};
  const expPages=continuationPages(experienceOverflow,'experience',nextPage);await addPages(expPages);experienceContinuationPages=expPages.length;nextPage+=expPages.length;
  const inspectPages=continuationPages(inspectionOverflow,'inspection',nextPage);await addPages(inspectPages);inspectionContinuationPages=inspectPages.length;nextPage+=inspectPages.length;
  const replyPages=continuationPages(replyOverflow,'reply',nextPage);await addPages(replyPages);replyContinuationPages=replyPages.length;nextPage+=replyPages.length;
  const remarksPages=continuationPages(remarksOverflow,'remarks',nextPage);await addPages(remarksPages);remarksContinuationPagesCount=remarksPages.length;nextPage+=remarksPages.length;
  if(options.annex){const annex=annexPages(interview,options.sections||[],nextPage);await addPages(annex);annexPageCount=annex.length;}
  return Object.assign(pdf.finish(),{experienceContinuationCount:experienceOverflow.length,experienceContinuationPages,inspectionContinuationCount:inspectionOverflow.length,inspectionContinuationPages,questionnaireContinuationCount:replyOverflow.length,questionnaireContinuationPages:replyContinuationPages,remarksContinuationCount:remarksOverflow.length,remarksContinuationPages:remarksContinuationPagesCount,annexPages:annexPageCount});
}

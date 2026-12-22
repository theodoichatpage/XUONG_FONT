const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),esbuild=require('esbuild'),svg2ttf=require('svg2ttf'),opentype=require('opentype.js');
const dir=path.join(__dirname,'../.qa');fs.mkdirSync(dir,{recursive:true});
function moduleFor(name,file){const output=path.join(dir,name+'.cjs');esbuild.buildSync({entryPoints:[path.join(__dirname,'..',file)],bundle:true,platform:'node',format:'cjs',outfile:output,external:['wawoff2','esm-potrace-wasm'],inject:[path.join(__dirname,'lib','dom-bbox-shim.mjs')]});return require(output);}
const {familyPreflight,missingFamilyStyles}=moduleFor('family-validation','site/family-validation.js');
const {createFontFamily}=moduleFor('family-generator','site/font-family.js');
const {vietnameseCheckCharacters}=moduleFor('coverage','site/font-coverage.js');
const {importFontFile}=moduleFor('import','site/font-import.js');
const {applyStyleMetadata}=require('../src/font-style-metadata');
function fixture({missing='',blank='',hole=false,shapes={}}={}){const chars=[...new Set([...vietnameseCheckCharacters,...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'])].filter(c=>c!==missing);const shape=hole?'M0 0H100V700H0Z M45 100V600H55V100Z':'M0 0H200V700H0Z';const xml='<svg xmlns="http://www.w3.org/2000/svg"><defs><font id="Fixture"><font-face font-family="Fixture" units-per-em="1000" ascent="1000" descent="-250"/><missing-glyph/>'+chars.map(c=>'<glyph unicode="&#'+c.codePointAt(0)+';" horiz-adv-x="260" d="'+(c===blank?'':shapes[c]||shape)+'"/>').join('')+'</font></defs></svg>';return applyStyleMetadata(svg2ttf(xml).buffer,{weight:400});}
const parse=b=>opentype.parse(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
(async()=>{
assert(familyPreflight(parse(fixture())).ready);assert(!familyPreflight(parse(fixture({missing:'Đ'}))).ready);assert(!familyPreflight(parse(fixture({blank:'ệ'}))).ready);assert(!familyPreflight(parse(fixture()),{baseWeight:200}).ready);assert.deepEqual(missingFamilyStyles(['Bold','Regular','Bold'],['Regular']),['Bold']);
const original=fixture();let results=[];const record={name:'Fixture',family:'Fixture',blob:new Blob([original])};await createFontFamily(record,['Regular','Bold'],'proof',r=>results.push(r),{baseWeight:400,existingStyles:['Regular','Bold']});assert.equal(results.length,0,'occupied slots were overwritten');
await assert.rejects(createFontFamily({...record,projectId:'p1'},['Bold'],'',()=>{},{}),/ảnh riêng/);   // kiểu thuộc dự án Family từ ảnh: dựng từ ảnh; font dựng từ ảnh lưu thành file vẫn tạo family được
await assert.rejects(createFontFamily({...record,blob:new Blob([fixture({missing:'Đ'})])},['Bold'],'',()=>{},{baseWeight:400}),/Đ/);
results=[];await createFontFamily(record,['Bold'],'',r=>results.push(r),{baseWeight:400});assert.equal(results.length,1);const exported=parse(new Uint8Array(await results[0].blob.arrayBuffer()));assert.equal(exported.tables.os2.usWeightClass,700);assert(exported.charToGlyph('Đ').path.commands.length);assert.equal(results[0].draft,true);
await assert.rejects(createFontFamily({...record,blob:new Blob([fixture({hole:true})])},['Black'],'',()=>{},{baseWeight:400}),/lòng chữ/);
{
// ị kiểu đậm: chấm nặng giữ khoảng hở với chân chữ, chấm trên to bằng chấm của i.
const i='M80 0H160V500H80Z M70 627H175V731H70Z',boxes=(font,c)=>{const list=[];for(const m of font.charToGlyph(c).path.commands){if(m.type==='M')list.push([]);if(Number.isFinite(m.x))list.at(-1).push(m);}return list.map(p=>({y0:Math.min(...p.map(q=>q.y)),y1:Math.max(...p.map(q=>q.y)),w:Math.max(...p.map(q=>q.x))-Math.min(...p.map(q=>q.x))})).sort((a,b)=>a.y0-b.y0);};
const made=[];await createFontFamily({...record,blob:new Blob([fixture({shapes:{i,'ị':i+' M68 -156H177V-46H68Z'}})])},['Bold'],'',r=>made.push(r),{baseWeight:400});
const bold=parse(new Uint8Array(await made[0].blob.arrayBuffer())),dotted=boxes(bold,'ị'),plain=boxes(bold,'i');
assert.equal(dotted.length,3,'ị phải còn đủ ba phần');assert(dotted[0].y1<=dotted[1].y0-35,'chấm nặng của ị dính chân chữ');assert(Math.abs(dotted[2].w-plain[1].w)<=2,'chấm trên của ị phải bằng chấm của i');
}
{
// Kiểu mảnh: gạch Đ không còn như sợi tóc. Bản nội suy: điểm bắt đầu khác nhau không được làm chữ teo.
const D='M80 0H400V700H80Z M160 80V620H320V80Z M20 330H240V375H20Z',made=[];
await createFontFamily({...record,blob:new Blob([fixture({shapes:{D:'M80 0H400V700H80Z M160 80V620H320V80Z','Đ':D}})])},['Light'],'',r=>made.push(r),{baseWeight:400});
const thin=parse(new Uint8Array(await made[0].blob.arrayBuffer())),path=thin.charToGlyph('Đ').path.commands.filter(c=>Number.isFinite(c.x)),left=Math.min(...path.map(c=>c.x)),bar=path.filter(c=>c.x<left+12).map(c=>c.y);
assert(Math.max(...bar)-Math.min(...bar)>=.5*45,'gạch Đ kiểu Light mảnh như sợi tóc: '+(Math.max(...bar)-Math.min(...bar)));
}
const imported=await importFontFile(record);assert(imported.glyphs.has('Đ'));assert(imported.glyphs.has('đ'));assert.equal(imported.styleMetrics.weight,400);
const {validateFamilyAnalysis}=await import('../src/family-analysis.mjs');const base={style:'ExtraLight',confidence:.95,basis:'visual',evidence:'Nét mảnh, không có nhãn',profile:{},words:[{text:'i',box:[0,0,1000,1000]}]};assert(validateFamilyAnalysis(base).needsConfirmation);assert(!validateFamilyAnalysis({...base,basis:'label'}).needsConfirmation);assert.throws(()=>validateFamilyAnalysis({...base,style:'Invented'}));
const {validateRepairDecisions}=await import('../src/repair-plan.mjs');assert.throws(()=>validateRepairDecisions({decisions:[{char:'A',action:'approve',reason:'ok'}]},[{char:'i'}]));
const {POST}=await import('../api/glyph-review.mjs');let calls=0;const realFetch=global.fetch;global.fetch=async(url,opts)=>{calls++;const request=JSON.parse(opts.body);assert(request.systemInstruction.parts[0].text.includes('top,left,bottom,right'));assert(!JSON.stringify(request).includes('AIza'));return Response.json({candidates:[{content:{parts:[{text:JSON.stringify({...base,basis:'visual'})}]}}]});};
const request=data=>new Request('http://localhost/api/glyph-review',{method:'POST',headers:{'Content-Type':'application/json','x-gemini-key':'test-only'},body:JSON.stringify(data)});
let response=await POST(request({mode:'family-analysis',image:'/9j/'}));assert.equal(response.status,200);assert((await response.json()).needsConfirmation);response=await POST(request({mode:'family-analysis',image:'not-image'}));assert.equal(response.status,400);assert.equal(calls,1);global.fetch=realFetch;
console.log('PASS: missing/blank Đ, weight mismatch, occupied-slot protection, image-family offset block, output cmap/weight, lost-counter rejection, import, AI confidence/response validation and mocked API route');
})().catch(e=>{console.error(e);process.exitCode=1});

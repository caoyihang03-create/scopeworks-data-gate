import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCsv,encodeCsv,gateCsv,spreadsheetSafe} from '../src/gate.mjs';
const schema={key:'id',fields:[{name:'id',source:'ID',type:'text',required:true},{name:'email',source:'Mail',type:'email',required:true},{name:'date',source:'Date',type:'date'},{name:'n',source:'Count',type:'integer'},{name:'note',source:'Note',type:'text'}]};
test('BOM, quote escaping, multiline and trailing empty field',()=>{
  assert.deepEqual(parseCsv('\uFEFFa,b,c\r\n"one, two","x\r\n""y""",\r\n'),{headers:['a','b','c'],rows:[['one, two','x\r\n"y"','']]});
});
test('malformed input and headers fail closed',()=>{
  for(const input of ['a,a\n1,2','a,\n1,2','a\n"broken','a\n"x"y','a\nabc"']) assert.throws(()=>parseCsv(input));
});
test('round trip preserves delimiters, spaces, Unicode and empty fields',()=>{
  const rows=[['中文','x,y',''],[' line ','\r\ntext','a"b']];
  assert.deepEqual(parseCsv(encodeCsv(['a','b','c'],rows)).rows,rows);
});
test('normalization and formula defense, duplicate groups all rejected',()=>{
  const src='ID,Mail,Date,Count,Note\nA,a@EXAMPLE.TEST,2024-02-29,+001,=2+2\nB,b@example.test,2025-02-29,10,note\nC,c@example.test,,1,\nC,bad,,2,\nD,d@example.test,,-8, @evil\nE,too-short\n';
  const a=gateCsv(src,schema);
  assert.equal(a.report.recordsRead,6);
  assert.equal(a.report.accepted,2);
  assert.equal(a.report.rejected,4);
  assert.equal(a.report.spreadsheetEscaped,2);
  assert.equal(a.report.reconciled,true);
  assert.deepEqual(parseCsv(a.csv).rows,[['A','a@example.test','2024-02-29','1',"'=2+2"],['D','d@example.test','','-8',"'@evil"]]);
  assert.deepEqual(gateCsv(src,schema),a);
  assert.deepEqual(a.report.rejectedRecords.filter(r=>r.issues.some(i=>i.code==='duplicate_key')).map(r=>r.record),[4,5]);
  assert.ok(!JSON.stringify(a.report).includes('@example.test'));
});
test('schema fails closed; no unsafe headers',()=>{
  const src='ID,Mail,Date,Count,Note\nA,a@example.test,,1,';
  assert.throws(()=>gateCsv(src,{...schema,key:'missing'}));
  assert.throws(()=>gateCsv(src,{...schema,fields:[{name:'=bad',source:'ID',type:'text',required:true}]}));
});
test('spreadsheet raw mode explicit; already escaped values unchanged',()=>{
  for(const s of ['=1','+1','-foo','@a',' \t=1','\tfoo']) assert.equal(spreadsheetSafe(s),"'"+s);
  assert.equal(spreadsheetSafe("'=1"),"'=1");
  const src='ID,Mail,Date,Count,Note\nA,a@example.test,,1,=foo';
  assert.equal(parseCsv(gateCsv(src,schema,{spreadsheet:false}).csv).rows[0][4],'=foo');
});
test('CR alone, no final newline, blank row accounting and header only',()=>{
  assert.deepEqual(parseCsv('a,b\rx,y').rows,[['x','y']]);
  assert.deepEqual(parseCsv('a,b\n\n').rows,[['']]);
  assert.deepEqual(parseCsv('a,b\r\n').rows,[]);
});

test('spreadsheet escaping cannot create duplicate destination keys',()=>{
  const src="ID,Mail,Date,Count,Note\n=a,a@example.test,,1,\n'=a,b@example.test,,1,";
  const result=gateCsv(src,schema);
  assert.equal(result.report.accepted,0);
  assert.equal(result.report.rejected,2);
  assert.equal(result.report.rejectedRecords[0].issues[0].code,'serialized_key_collision');
  assert.equal(gateCsv(src,schema,{spreadsheet:false}).report.accepted,2);
});

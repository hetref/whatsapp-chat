import {test} from 'node:test';
import assert from 'node:assert/strict';
import {expandAudience,workbookAudience} from '../lib/campaigns/audience.ts';
import {parseCsvText} from '../lib/campaigns/types.ts';

test('CSV separates main and alternate consent, handles NA and rejects malformed numbers',()=>{
  const csv='student_id,phone_number,alternate_phone,consent,evidence,alternate_consent,alternate_evidence\r\n'+
    'S1,9000000000,9000000001,Verified,"record, 1",Unknown,\r\nS2,9000000002,NA,Opted out,,,\r\nS3,bad,NA,Verified,record,,';
  const result=expandAudience(parseCsvText(csv).rows,'phone_number','alternate_phone','');
  assert.equal(result.people.length,3);
  assert.equal(result.invalid,1);
  const primary=result.people.find(p=>p.phoneNumber.endsWith('00'));
  assert.equal(primary.evidence,'record, 1');
  assert.equal(primary.customFields.alternate_phone,undefined);
  assert.equal(primary.customFields.evidence,undefined);
  assert.equal(result.people.find(p=>p.phoneNumber.endsWith('01')).evidence,'');
  assert.equal(result.people.find(p=>p.phoneNumber.endsWith('02')).excluded,true);
});

test('shared numbers retain both student references without student names',()=>{
  const result=expandAudience(['S1','S2'].map(student_id=>({student_id,student_name:'Private',phone:'9000000000',consent:'Verified',evidence:'ref',review:'Confirmed'})),'phone','','student_name');
  assert.equal(result.people.length,1);
  assert.equal(result.people[0].links.length,2);
  assert.equal(result.people[0].contactName,'');
  assert.equal(result.people[0].customFields.student_name,undefined);
});

test('workbook selection, cap, held phones and mismatched IDs',()=>{
  const summary=[];
  summary[22]=[null,null,2,null,null,null,1];
  const phones=[['Phone ID'],...['P1','P2','P3'].map((key,i)=>[key,'+91900000000'+i,'School','Main',1,'Verified','ref','Single',null,null,i?2:1,i===2?'Queued':'Unsent'])];
  const links=[['Phone ID','Mobile','Student ID'],...phones.slice(1).map(([key,phone],i)=>[key,phone,'S'+i,'Private','School','Main','B2'])];
  const selected=workbookAudience(phones,links,summary);
  assert.equal(selected.length,2);
  assert.equal(expandAudience(selected,'phone_number','','').people.filter(p=>p.evidence).length,1);
  phones[3][11]='Unsent';
  assert.throws(()=>workbookAudience(phones,links,summary),/cap/);
  links[1][1]='9000000009';
  assert.throws(()=>workbookAudience(phones,links),/agree/);
});
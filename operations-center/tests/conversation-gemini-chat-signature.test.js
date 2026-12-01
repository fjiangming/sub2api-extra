'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { fixture, event } = require('./conversation-logs-fixture');
const { s3Receiver } = require('./conversation-s3-fixture');
const { defaults, bodyDigest } = require('../src/conversation-log-store');
const { maskPayload } = require('../src/services/conversation-redaction');
const { REDACTION_VERSION, redactionPolicyHash } = require('../src/services/conversation-sensitive');
const { ConversationPushStore } = require('../src/conversation-push-store');
const { ConversationPushService } = require('../src/services/conversation-push-service');

const dummy = 'skip_thought_signature_validator';
const opaque = 'ZmljdGlvbmFsLXByb3RvY29sLXNpZ25hdHVyZQ==';
const call = signature => ({id:'call_fixture',type:'function',function:{name:'lookup',arguments:'{"email":"alice@example.com"}'},
  extra_content:{google:{thought_signature:signature}}});
const request = (signature = dummy) => ({model:'gemini-carbon',messages:[
  {role:'assistant',tool_calls:[call(signature)]},{role:'user',content:'contact alice@example.com'}]});
const response = (signature = dummy) => ({object:'chat.completion',choices:[{index:0,finish_reason:'tool_calls',
  message:{role:'assistant',content:'contact alice@example.com',tool_calls:[call(signature)]}}]});
const chunk = (signature = dummy) => ({object:'chat.completion.chunk',choices:[{index:0,
  delta:{tool_calls:[{index:0,extra_content:{google:{thought_signature:signature}}}]}}]});
const mask = (req, res = '{}', frames = [], policy = defaults) => maskPayload({request:Buffer.from(req),response:Buffer.from(res),frames},policy,Buffer.alloc(32,1));
const raw = value => Buffer.from(value).toString('base64');

test('AI Studio fixed Chat signatures keep lexical bytes while actual personal data is masked', () => {
  const req = JSON.stringify(request()).replace('"thought_signature":"skip_', '"thought_signature" : "\\u0073kip_')
    .replace('"messages":', '"n":1.2300,"big":9007199254740993,"messages":');
  const result = mask(req,JSON.stringify(response()));
  assert.deepEqual(result.warnings,[]);
  for (const text of [result.payload.request.toString(),result.payload.response.toString()]) {
    assert(!text.includes('alice@example.com'));assert(text.includes('call_fixture'));assert(text.includes('lookup'));
  }
  assert(result.payload.request.toString().includes('"thought_signature" : "\\u0073kip_thought_signature_validator"'));
  assert(result.payload.request.toString().includes('"n":1.2300,"big":9007199254740993'));
  assert.equal(JSON.parse(result.payload.request).messages[0].tool_calls[0].extra_content.google.thought_signature,dummy);
  assert.equal(JSON.parse(result.payload.response).choices[0].message.tool_calls[0].extra_content.google.thought_signature,dummy);
});

test('Chat signature-only SSE deltas and WebSocket frames preserve protocol metadata and text redaction', () => {
  const chunks = [chunk(),{object:'chat.completion.chunk',choices:[{index:0,delta:{content:'alice@'}}]},
    {object:'chat.completion.chunk',choices:[{index:0,delta:{content:'example.com'}}]}];
  const sse = chunks.map(value=>'data: '+JSON.stringify(value)+'\r\n\r\n').join('')+'data: [DONE]\r\n\r\n';
  const result = mask(JSON.stringify(request()),sse);
  assert.deepEqual(result.warnings,[]);assert(!result.payload.response.toString().includes('alice@'));
  assert(result.payload.response.toString().includes(dummy));assert(result.payload.response.toString().endsWith('data: [DONE]\r\n\r\n'));
  const frames = [{direction:'out',at:0,binary:false,body:Buffer.from(JSON.stringify(request()))},
    ...chunks.map((value,index)=>({direction:'in',at:index+1,binary:false,body:Buffer.from(JSON.stringify(value))}))];
  const ws = mask('','',frames);
  assert.deepEqual(ws.warnings,[]);assert.equal(ws.payload.frames.length,frames.length);
  assert.equal(JSON.parse(ws.payload.frames[1].body).choices[0].delta.tool_calls[0].extra_content.google.thought_signature,dummy);
  assert.match(ws.payload.frames.slice(2).map(frame=>JSON.parse(frame.body).choices[0].delta.content).join(''),/^<EMAIL_[A-F0-9]{12}>$/);
  assert.deepEqual(ws.payload.frames.map(({body,...metadata})=>metadata),frames.map(({body,...metadata})=>metadata));
});

test('real Chat thought signatures remain opaque and custom rules cannot rewrite protocol signatures', () => {
  const result = mask(JSON.stringify(request(opaque)),JSON.stringify(response(opaque)));
  const ws = mask('','',[{direction:'in',at:1,binary:false,body:Buffer.from(JSON.stringify(chunk(opaque)))}]);
  assert.deepEqual(result.warnings,['OPAQUE_SIGNATURE']);
  assert(result.payload.request.toString().includes(opaque));assert(result.payload.response.toString().includes(opaque));
  assert.deepEqual(ws.warnings,['OPAQUE_SIGNATURE']);assert(ws.payload.frames[0].body.toString().includes(opaque));
  assert(!result.payload.request.toString().includes('alice@example.com'));
  for (const signature of [dummy,opaque]) {
    assert.throws(()=>mask(JSON.stringify(request(signature)),'{}',[],{...defaults,custom:[{from:signature,to:'changed'}]}),/PROTECTED_FIELD_MATCH/);
  }
});

test('unknown, misplaced, invalid and nested Chat signature lookalikes still fail closed', () => {
  const invalid = [];
  for (const role of ['user','tool','system']) { const value=request();value.messages[0].role=role;invalid.push(value); }
  for (const type of ['custom',undefined]) { const value=request();value.messages[0].tool_calls[0].type=type;invalid.push(value); }
  const noFunction=request();delete noFunction.messages[0].tool_calls[0].function;invalid.push(noFunction);
  const noModel=request();delete noModel.model;invalid.push(noModel);
  const badObject=response();badObject.object='response';invalid.push(badObject);
  const badIndex=response();badIndex.choices[0].index=-1;invalid.push(badIndex);
  const badRole=chunk();badRole.choices[0].delta.role='user';invalid.push(badRole);
  const noIndex=chunk();delete noIndex.choices[0].delta.tool_calls[0].index;invalid.push(noIndex);
  invalid.push({extra_content:{google:{thought_signature:dummy}}});
  invalid.push({arguments:JSON.stringify(request())});
  const embedded=request();embedded.messages[0].tool_calls[0].function.arguments=JSON.stringify(request());invalid.push(embedded);
  invalid.push(request('unrecognized signature with spaces'));
  for (const value of invalid) assert.throws(()=>mask(JSON.stringify(value)),/UNINSPECTABLE_CONTENT/,JSON.stringify(value));
});

test('additive Chat support keeps existing redaction hashes and valid archived copies current', t => {
  const f=fixture();t.after(()=>f.close());
  const policy=f.store.configure({...f.store.policy(),mode:'dual'});
  const row=event('preexisting-masked-copy');f.store.ingest(row);
  const before=f.store.detail(row.id),blob=f.store.db.prepare('SELECT masked FROM cl_records WHERE id=?').get(row.id).masked;
  assert.equal(REDACTION_VERSION,7);assert.equal(before.redaction_policy_hash,redactionPolicyHash(policy));
  assert.equal(f.store.detail(row.id).redaction_outdated,false);
  assert.deepEqual(f.store.db.prepare('SELECT masked FROM cl_records WHERE id=?').get(row.id).masked,blob);
});

for (const signature of [dummy,opaque]) test('durable AI Studio receipt through masked webhook and JSONL delivery: '+(signature===dummy?'fixed':'opaque'), async t => {
  const receiver=await s3Receiver();
  const f=fixture(),push=new ConversationPushStore(f.store).initialize(),service=new ConversationPushService(push);
  t.after(async()=>{await service.stop();f.close();await receiver.close();});
  const policy=f.store.configure({...f.store.policy(),mode:'dual'}),current=push.policy();
  push.configure({...current,enabled:true,automatic:true,source:'masked',allowPrivateNetwork:true,
    webhook:{...current.webhook,enabled:true,url:receiver.url+'/logs'},
    s3:{...current.s3,enabled:true,endpoint:receiver.url,bucket:'fixture-bucket',accessKeyId:'fictional',secretAccessKey:'fictional',
      jsonl:{...current.s3.jsonl,flushMinutes:0}}});
  const req=JSON.stringify(request(signature)),res=JSON.stringify(response(signature));
  const row=event('ai-studio-delivery-'+signature,{model:'gemini-carbon',request:raw(req),response:raw(res),policy_version:policy.version,capture_version:2});
  row.body_sha256=bodyDigest({request:Buffer.from(req),response:Buffer.from(res),frames:[]});
  assert.deepEqual(f.store.receive(row),{accepted:true,id:row.id,body_sha256:row.body_sha256});
  assert(f.store.detail(row.id).processing_pending);assert.equal(push.scanAutomatic().created,0);
  const original=f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(row.id).original;
  for (const suffix of ['','-wal']) assert(!fs.readFileSync(f.store.file+suffix).includes(Buffer.from('alice@example.com')));
  assert(f.store.processPending(row.id));
  const saved=f.store.detail(row.id);
  assert(saved.original&&saved.masked);assert.equal(saved.processing_error,'');assert.equal(saved.processing_pending,0);
  assert.deepEqual(saved.inspection_warnings,signature===dummy?[]:['OPAQUE_SIGNATURE']);
  assert.deepEqual(f.store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(row.id).original,original);
  assert.equal(f.store.payload(row.id,'original','request').text,req);
  assert.equal(f.store.payload(row.id,'original','response').text,res);
  assert.equal(push.scanAutomatic().created,2);
  const job=push.db.prepare("SELECT * FROM cl_push_jobs WHERE record_id=? AND destination='webhook'").get(row.id),envelope=push.envelope(job);
  assert.equal(envelope.source,signature===dummy?'masked':'original');
  if(signature!==dummy)assert.equal(envelope.fallback_reason,'INSPECTION_INCOMPLETE');
  await service.tick();await service.jsonl.collect();service.jsonl.store.flush();await service.jsonl.tick();await service.jsonl.tick();
  assert.equal(push.db.prepare("SELECT COUNT(*) n FROM cl_push_jobs WHERE status='sent'").get().n,2);
  const webhook=JSON.parse(receiver.completed.find(value=>value.path==='/logs').body);
  const jsonl=JSON.parse(receiver.completed.find(value=>value.path.endsWith('.jsonl')).body.toString().trim());
  for (const delivery of [webhook,jsonl]) {
    assert.equal(delivery.request_id,row.request_id);
    assert.equal(JSON.parse(delivery.request).messages[0].tool_calls[0].extra_content.google.thought_signature,signature);
    assert.equal(delivery.request.includes('alice@example.com'),signature!==dummy);
    assert.equal(delivery.response.includes('alice@example.com'),signature!==dummy);
    if(signature!==dummy){assert.equal(delivery.request,req);assert.equal(delivery.response,res);}
  }
});

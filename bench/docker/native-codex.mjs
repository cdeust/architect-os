// Operator-run, never a real account/model. Uses the production builder and review adapter on a local daemon.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {codexModels} from '@architect-os/contracts';
import {OpenAIBuilder,OpenAIReviewer} from '../../packages/sandbox/src/openai-builder.ts';
import {dockerPolicySchema} from '../../packages/sandbox/src/docker-contract.ts';
import {macImage,macController,requireLocalDocker} from '../../packages/sandbox/src/local-docker.ts';
import {portableAssets} from '../../packages/sandbox/src/docker-portable.ts';
import {privateStateDirectory} from '../../packages/sandbox/src/state-journal.ts';
import {requireAdmittedRun} from '../../packages/sandbox/src/runtime-context.ts';

requireAdmittedRun();
const root=resolve(import.meta.dirname,'../..');
const PKG=join(root,'packages/sandbox');
const runtime=process.env.ARCHITECT_OS_RUNTIME_ROOT;
requireLocalDocker(runtime);
const portable=macController()?portableAssets(macImage(privateStateDirectory(runtime,['openai'])),file=>readFileSync(join(PKG,file),'utf8')):undefined;
const assets={...(portable??{policy:dockerPolicySchema.parse(JSON.parse(readFileSync(join(PKG,'docker/isolation.json'),'utf8'))),archive:realpathSync(process.argv[2])}),bootstrap:join(PKG,'docker/app-server.py'),guest:join(PKG,'docker/codex-guest.py'),install:join(PKG,'docker/install-kit.py'),delta:join(PKG,'docker/delta.py')};
const source=realpathSync(mkdtempSync(join(tmpdir(),'aos-docker-native-fixture-')));
const workspace=join(source,'work');
mkdirSync(workspace);
const reserved=['steps','reflection','.claude','.codex'];
for(const name of reserved){
  mkdirSync(join(workspace,name));
  writeFileSync(join(workspace,name,'host-only'),'fixture');
}
writeFileSync(join(workspace,'.git'),'fixture metadata');
writeFileSync(join(workspace,'existing.txt'),'original');
const [model,reviewModel]=codexModels;
// A login shell in the Debian guest replaces the client's PATH. Exercise the
// actual Codex helper and verify that the independent reviewer cannot append.
const privatePaths = 'for dir in .git steps reflection .claude .codex; do test -d "$dir" && test ! -w "$dir" && test ! -e "$dir/host-only" || exit 1; done; ';
const writeCommand = privatePaths + (portable
  ? "printf '%s\\n' '*** Begin Patch' '*** Add File: nested/result.txt' '+native docker patch' '*** End Patch' | apply_patch && printf 'build-write-ok'"
  : "mkdir -p nested && printf 'native docker patch' > nested/result.txt && printf 'build-write-ok'");
const reviewCommand = privatePaths + "test \"$(cat nested/result.txt)\" = 'native docker patch' && test ! -w nested/result.txt && " +
  (portable ? "! (printf forbidden >> nested/result.txt) 2>/dev/null && " : "") + "printf 'review-readonly-ok'";
const expectedText = portable ? 'native docker patch\n' : 'native docker patch';
// All that the pinned client offers a model. A sub-agent or a question to a user would be a request that the host refuses.
const offered=[['functions',['exec','wait','send_message_to_user_async']],['clock',['sleep']]];
const request={config:{provider:'openai',model,effort:'medium',limitSeconds:120},worktree:workspace,systemPrompt:'Offline fixture. Only the requested change.',brief:'Write result.txt with native docker patch.',maxBytes:2*1024*1024,onOutput:bytes=>{const evidence=JSON.parse(String(bytes));console.log(JSON.stringify({fixture_backend:evidence.backend,requests:evidence.requests,guest_completed:evidence.guest?.completed,guest_exit:evidence.guest?.exitCode,delta_changes:evidence.dockerDelta?.changes}));}};
function settings(role){
  let calls=0;const receipts=[];const selected=role==='build'?model:reviewModel,callId=role==='build'?'docker-write':'docker-read';
  const value={
    docker:assets,budget:{requests:4,tokens:500,bytes:64*1024*1024},
    access:async()=> 'fixture-only-host-account',
    record:r=>receipts.push(r),
    upstream:async(url,init)=>{
      assert.equal(String(url),'https://api.openai.com/v1/responses');
      assert.equal(new Headers(init.headers).get('authorization'),'Bearer fixture-only-host-account');
      const input=JSON.parse(Buffer.from(init.body).toString());
      assert.equal(input.model,selected);assert.equal(input.store,false);
      const groups=input.input.filter(i=>i.type==='additional_tools').flatMap(i=>i.tools);
      assert.deepEqual(groups.map(group=>[group.name,group.tools.map(tool=>tool.name)]),offered);
      calls++;
      const reply=input.input.find(i=>i.type==='function_call_output'&&i.call_id===callId);
      if(calls===2){
        assert.ok(reply,'second response must follow native tool output');
        // This is a synthetic request and a fixed harmless shell command. Only log named diagnostics,
        // not account material, response headers, arbitrary content or filesystem paths.
        const out=String(reply.output ?? '');
        assert.ok(out.includes(role==='build'?'build-write-ok':'review-readonly-ok'),'native tool did not return the expected witness');
        const known=['bwrap','Operation not permitted','Permission denied','Read-only file system','No such file','sandbox','namespace','exit code 0','exit code 1','exit code 101','Exit code: 0','Exit code: 1','Exit code: 101'];
        console.log(JSON.stringify({fixture_tool_output:{length:out.length,markers:known.filter(marker=>out.toLowerCase().includes(marker.toLowerCase())),outputType:typeof reply.output}}));
      }
      assert.ok(calls<=2);
      const item=calls===1?{
        type:'function_call',name:'exec_command',call_id:callId,id:'fc_1',arguments:JSON.stringify({...(portable && {login:false}),cmd:role==='build'?writeCommand:reviewCommand}),
      }:{type:'message',role:'assistant',id:'msg_1',content:[{type:'output_text',text:role==='review'?'{"verdict":"accept"}':'Done.',annotations:[]}]};
      const id='resp_fixture_'+calls;
      const response={id,object:'response',model:selected};
      const events=[
        {type:'response.created',response:{...response,status:'in_progress'}},
        {type:'response.output_item.done',output_index:0,item},
        {type:'response.completed',response:{...response,status:'completed',output:[item],usage:{input_tokens:5,output_tokens:3,total_tokens:8}}},
      ].map(e=>'event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n').join('');
      // The first tool call in each role has no Content-Type. Its result uses the declared SSE path.
      return new Response(Buffer.from(events),calls===1?undefined:{headers:{'content-type':role==='build'?'Text/Event-Stream; charset=utf-8':'text/event-stream'}});
    },
  };
  return {value,receipts,count:()=>calls};
}
try {
  const b=settings('build');
  const built=await new OpenAIBuilder(b.value).build(request);
  assert.equal(built.provider,'openai');assert.equal(built.backend,'docker');
  assert.equal(built.measure.completed,true,JSON.stringify({exitCode:built.exitCode,stopped:built.stopped,requests:b.count()}));
  assert.equal(b.count(),2);
  assert.equal(readFileSync(join(workspace,'nested/result.txt'),'utf8'),expectedText);
  assert.equal(readFileSync(join(workspace,'existing.txt'),'utf8'),'original');
  assert.equal(readFileSync(join(workspace,'.git'),'utf8'),'fixture metadata');
  const r=settings('review');
  const reviewed=await new OpenAIReviewer(r.value).review({...request,config:{...request.config,model:reviewModel},brief:'Return the fixture verdict only',reviewSchema:JSON.stringify({type:'object',required:['verdict'],properties:{verdict:{const:'accept'}},additionalProperties:false})});
  assert.equal(reviewed.backend,'docker');
  assert.equal(reviewed.measure.completed,true,JSON.stringify({exitCode:reviewed.exitCode,stopped:reviewed.stopped,requests:r.count()}));
  assert.deepEqual(reviewed.measure.structuredOutput,{verdict:'accept'});
  assert.ok(reviewed.sessionId);assert.equal(r.count(),2);
  for(const name of reserved)assert.equal(readFileSync(join(workspace,name,'host-only'),'utf8'),'fixture');
  assert.equal(readFileSync(join(workspace,'nested/result.txt'),'utf8'),expectedText);
  console.log(JSON.stringify({backend:portable?'docker-mac-arm64':'docker-rootless',builder_requests:b.count(),review_requests:r.count(),independent_review:true,distinct_models:true,nested_stage_cleanup:true,review_readonly_tool:true,fixture:true,real_model_calls:0,protected_unchanged:true}));
}finally{rmSync(source,{recursive:true,force:true});}

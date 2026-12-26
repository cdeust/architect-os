"""Unactivated witness for Codex 0.170.0 app-server externalSandbox.
Used only via the rootless Docker fixture with an in-memory synthetic provider.
Never invoke outside the audited Docker outer wrapper.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

CLIENT = Path('/opt/aos-builder/bin/codex')
WIRE_LIMIT = 64 * 1024 * 1024


def read():
    raw = sys.stdin.buffer.readline(WIRE_LIMIT + 1)
    if len(raw) > WIRE_LIMIT or not raw.endswith(b'\n'):
        raise ValueError('fixture framing')
    return json.loads(raw)


def build(role, *, outer, expected_uid, expected_gid, received, snapshot_delta):
    if outer != 'docker' or role not in ('build', 'review') or os.getuid() != expected_uid or os.getgid() != expected_gid:
        raise ValueError('fixture outer contract')
    spec = received
    if spec['host'] != '127.0.0.1' or not isinstance(spec['port'], int):
        raise ValueError('fixture relay')
    with CLIENT.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != spec['digest']:
            raise ValueError('fixture client digest')
    with tempfile.TemporaryDirectory(dir='/tmp') as home:
        env = {'HOME': home, 'CODEX_HOME': home, 'TMPDIR': home, 'LANG': 'C.UTF-8', 'PATH': '/usr/local/bin:/usr/bin:/bin'}
        version = subprocess.check_output([str(CLIENT), '--version'], env=env, stdin=subprocess.DEVNULL).decode().strip()
        if version != spec['version']:
            raise ValueError('fixture version')
        fifo = Path(home) / 'run.fifo'
        os.mkfifo(fifo, mode=0o600)
        settings = [
            'model_provider="step"', 'model_providers.step.name="step"',
            'model_providers.step.base_url="http://127.0.0.1:%d/v1"' % spec['port'],
            'model_providers.step.auth.command="/usr/bin/head"',
            'model_providers.step.auth.args=' + json.dumps(['-n', '1', str(fifo)]),
            'model_providers.step.auth.refresh_interval_ms=0',
            'model_providers.step.wire_api="responses"', 'model_providers.step.requires_openai_auth=false',
            'model_providers.step.supports_websockets=false', 'model_providers.step.request_max_retries=0',
            'model_providers.step.stream_max_retries=0', 'mcp_servers={}', 'approval_policy="never"',
            'analytics.enabled=false', 'feedback.enabled=false', 'web_search="disabled"',
            'check_for_update_on_startup=false', 'model_reasoning_effort=' + json.dumps(spec['effort']),
            'model=' + json.dumps(spec['model']),
        ]
        cmd = [str(CLIENT), 'app-server', '--stdio']
        for setting in settings:
            cmd += ['-c', setting]
        for feature in ('plugins', 'apps', 'hooks', 'multi_agent', 'multi_agent_v2', 'memories'):
            cmd += ['--disable', feature]
        # Only this one-use scoped proxy capability goes into the fixture; no account grant.
        with os.fdopen(os.open(fifo, os.O_RDWR | os.O_NONBLOCK), 'wb', buffering=0) as writer:
            writer.write(spec.pop('token').encode('ascii') + b'\n')
            with subprocess.Popen(cmd, cwd=Path.cwd(), env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
                seen = 0
                pending = []
                thread = None
                turn = None
                report = ''
                def send(message):
                    proc.stdin.write(json.dumps(message, separators=(',', ':')).encode() + b'\n')
                    proc.stdin.flush()
                def get():
                    nonlocal seen
                    line = proc.stdout.readline(WIRE_LIMIT + 1)
                    seen += 1
                    if not line or not line.endswith(b'\n') or len(line) > WIRE_LIMIT or seen > 10000:
                        raise ValueError('fixture rpc framing')
                    value = json.loads(line)
                    if 'id' in value and 'method' in value:
                        # No approval or dynamic tool RPC is authorized by this witness.
                        send({'jsonrpc':'2.0','id':value['id'],'error':{'code':-32601,'message':'Fixture request refused'}})
                        raise ValueError('fixture unsolicited request')
                    return value
                def call(identifier, method, params):
                    send({'jsonrpc':'2.0','id':identifier,'method':method,'params':params})
                    while True:
                        value = get()
                        if value.get('id') == identifier:
                            if 'error' in value or 'result' not in value:
                                raise ValueError('fixture rpc refused ' + method)
                            return value['result']
                        if 'method' in value:
                            pending.append(value)
                try:
                    call(1, 'initialize', {'clientInfo':{'name':'aos-external-witness','version':'0.1.0'},'capabilities':{'experimentalApi':True}})
                    send({'jsonrpc':'2.0','method':'initialized'})
                    result = call(2, 'thread/start', {'model':spec['model'],'modelProvider':'step','cwd':str(Path.cwd()),'approvalPolicy':'never','sandbox':'read-only','ephemeral':True,'baseInstructions':spec['systemPrompt']})
                    thread = result['thread']['id']
                    params = {'threadId':thread,'input':[{'type':'text','text':spec['brief'],'text_elements':[]}], 'sandboxPolicy':{'type':'externalSandbox','networkAccess':'restricted'},'approvalPolicy':'never','effort':spec['effort']}
                    if role == 'review':
                        params['outputSchema'] = json.loads(spec['schema'])
                    result = call(3, 'turn/start', params)
                    turn = result['turn']['id']
                    terminal = None
                    while terminal is None:
                        event = pending.pop(0) if pending else get()
                        method = event.get('method')
                        payload = event.get('params', {})
                        if payload.get('threadId') != thread:
                            continue
                        if method == 'item/completed' and payload.get('turnId') == turn:
                            item = payload.get('item', {})
                            if item.get('type') == 'agentMessage':
                                report = item['text']
                        if method == 'turn/completed' and payload.get('turn', {}).get('id') == turn:
                            terminal = payload['turn'].get('status')
                            if terminal not in ('completed','failed','interrupted'):
                                raise ValueError('fixture terminal invalid')
                    completed = terminal == 'completed'
                    evidence = {'exitCode':0 if completed else 1,'completed':completed,'uid':os.getuid(),'version':version,'report':report}
                    if role == 'review': evidence['threadId'] = thread
                    if completed and role == 'build': evidence['delta'] = snapshot_delta()
                    print(json.dumps({'kind':'result','guest':evidence}, separators=(',', ':')), flush=True)
                finally:
                    proc.stdin.close()
                    proc.terminate()
                    try:
                        proc.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait(timeout=5)

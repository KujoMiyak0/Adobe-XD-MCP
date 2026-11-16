import assert from 'node:assert/strict';
import test from 'node:test';
import { createXDLiveBridge } from '../dist/live.js';
import { createXDLiveClient } from '../dist/live-client.js';

test('multiple clients share state and command history without binding the same port', async () => {
  const host = createXDLiveBridge({port: 0, token:'shared-test'});
  await host.start();
  const first = createXDLiveClient({port:host.port,token:'shared-test'});
  const second = createXDLiveClient({port:host.port,token:'shared-test'});
  const headers = {authorization:'Bearer shared-test','content-type':'application/json'};
  try {
    await fetch(`http://127.0.0.1:${host.port}/v1/state`,{method:'POST',headers,body:JSON.stringify({document:{name:'Test.xd'},layers:[]})});
    assert.equal((await first.getStatus()).document.name,'Test.xd');
    const queued=await first.enqueue({type:'rename_node',targetGuid:'x',name:'test'});
    assert.equal((await second.getCommandStatus(queued.id)).status,'queued');
    const denied=await fetch(`http://127.0.0.1:${host.port}/v1/bridge/status`);
    assert.equal(denied.status,401);
  } finally { await host.close(); }
});

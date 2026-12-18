// Uses the locally available protocol definition, synthetic values and no socket.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProtocol } from '../src/proto.mjs';
import { automationWireId } from '../src/automation-policy.mjs';
import { createAccountProfile, PROFILE_READ_REQUESTS } from '../src/account-profile.mjs';
import { guildShipFixture, config } from './fixtures/guild-ships.mjs';

const root = fs.realpathSync(os.tmpdir()), directory = fs.mkdtempSync(path.join(root, 'cw-guild-protocol-'));
try {
  const protocol = loadProtocol(), fixture = guildShipFixture(protocol, directory), player = fixture.player;
  const guildId = player.guildId, uid = player.playerId, member = '9007199254740995';
  const ship = fixture.roundtripShip(fixture.ship({ id: 1, type: 3, material: '橡胶圈', num: 5 }));
  const responses = {
    GuildInfoResponse: { guild: { guildId: automationWireId(guildId), name: '离线联盟', level: 7, memberCount: 2 }, myTitle: 2 },
    GuildTechInfoResponse: { tech: [{ techId: 7, level: 3 }] }, SeasonTaskStageResponse: { stage: 2 },
    MyGuildAidResponse: { aids: [{ reqId: automationWireId('9007199254741011'), reqItemId: '橡胶圈', helper: { playerId: automationWireId(member), nickname: '盟友', avatar: {} } }] },
    GuildAidListResponse: { askItems: [{ reqId: automationWireId('9007199254741013'), reqItemId: '橡胶圈', asker: { playerId: automationWireId(member), nickname: '盟友', avatar: {} }, endTime: 1800000000 }] },
    GuildShipResponse: { period: 3, ship: [ship], ownRun: [] },
  };
  const calls = [];
  const client = { connected: true, protocol,
    async request(name, body, response) {
      assert.equal(PROFILE_READ_REQUESTS[name], response); assert(protocol[name] && protocol[response]);
      calls.push(name); protocol[name].decode(protocol[name].encode(body).finish());
      return protocol[response].decode(protocol[response].encode(responses[response]).finish());
    },
    send() { assert.fail('不允许发送写请求'); }, sendWatch() { assert.fail('不允许发送写请求'); },
  };
  const session = { player, client, paused: false, generation: 1 }, account = { id: 'isolated', roleId: uid };
  const service = createAccountProfile({ getContext: () => ({ account, session, config, protocol, playerObservedAt: Date.now() }),
    schedule: async (_context, work, enabled) => enabled() ? work() : undefined, minRefreshMs: 0 });
  const accepted = service.refresh(account.id, ['guild']); assert.equal(accepted.statusCode, 202);
  await service.drain(account.id);
  const group = service.get(account.id).snapshot.groups.guild;
  assert.equal(group.status, 'fresh', JSON.stringify(group.reason));
  assert.equal(group.data.guildId, guildId, '000 结尾的真实 int64 联盟 ID 不应被过滤');
  assert.equal(group.data.memberAidStatus, 'fresh'); assert.equal(group.data.memberAids[0].id, '9007199254741013');
  assert.equal(group.data.memberAids[0].requester, '盟友');
  assert.equal(group.data.shipStatus, 'fresh'); assert.equal(group.data.shipPeriod, 3);
  assert.equal(group.data.ships[0].cabins[0].requirements[0].id, '橡胶圈');
  assert.equal(group.data.ships[0].cabins[0].requirements[0].quantity, '5');
  assert.equal(group.data.ships[0].occupiedCount, null, '未编码的船员字段不能假定空位');
  assert.deepEqual(calls, ['GuildInfoRequest', 'GuildTechInfoRequest', 'SeasonTaskStageRequest', 'MyGuildAidRequest', 'GuildAidListRequest', 'GuildShipRequest', 'GuildInfoRequest']);
  responses.GuildShipResponse = {};
  service.refresh(account.id, ['guild']); await service.drain(account.id);
  assert.equal(service.get(account.id).snapshot.groups.guild.data.shipStatus, 'failed', '协议未编码期次不能假定活动未开放');
  responses.GuildShipResponse = { period: 0 };
  service.refresh(account.id, ['guild']); await service.drain(account.id);
  assert.equal(service.get(account.id).snapshot.groups.guild.data.shipStatus, 'inactive', '协议明确编码零期次才表示未开放');
  console.log('联盟资料本地协议编解码通过：精确 ID、成员求助、商船需求与未知舱位；无游戏连接');
} finally {
  assert.equal(path.dirname(directory), root); fs.rmSync(directory, { recursive: true, force: true });
}

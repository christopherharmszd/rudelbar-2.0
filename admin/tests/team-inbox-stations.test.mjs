import assert from 'node:assert/strict';
import test from 'node:test';
import {teamInboxStations} from '../public/team-inbox-stations.js';

test('the team inbox omits the disabled duplicate and keeps the active DJ entrance', () => {
  const oldDj = {id: 'legacy-dj', enabled: false};
  const activeDj = {id: 'linked-dj', enabled: true};
  const karaoke = {id: 'karaoke', enabled: true};
  const requests = [{stationId: activeDj.id, status: 'new'}];
  assert.deepEqual(teamInboxStations([oldDj, activeDj, karaoke], requests), [activeDj, karaoke]);
});

test('a disabled station stays available for both open and closed existing requests', () => {
  const oldDj = {id: 'legacy-dj', enabled: false};
  for (const status of ['new', 'done']) {
    assert.deepEqual(teamInboxStations([oldDj], [{stationId: oldDj.id, status}]), [oldDj]);
  }
});

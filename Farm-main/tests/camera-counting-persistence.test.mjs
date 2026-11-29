import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../api/_lib/cameraGateway.ts', import.meta.url), 'utf8');
const supabaseStub = 'data:text/javascript,' + encodeURIComponent(
  'export function getSupabaseServer(){return null;}'
  + 'export function getSupabaseServiceRole(){return globalThis.__cameraCountingClient ?? null;}',
);
const emailStub = 'data:text/javascript,' + encodeURIComponent(
  'export async function recordAndSendAutomatedNotification(){return {sent:false};}'
  + 'export async function reportSystemServiceState(){return {ok:true};}',
);
const compiled = ts.transpileModule(
  source
    .replace("from './supabaseServer'", `from '${supabaseStub}'`)
    .replace("from './emailNotifications'", `from '${emailStub}'`),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const {
  cameraGatewayOwnerId,
  getCameraGatewayState,
  finishCameraCountingSession,
  loadCameraCountingOverview,
  persistCameraGatewayHeartbeat,
  persistCameraCountingCrossings,
  persistCameraCountingCrossingsWithStatus,
  setCameraCountingSessionArchived,
  startCameraCountingSession,
} = await import(
  'data:text/javascript;base64,' + Buffer.from(compiled).toString('base64')
);

function reset(client) {
  delete globalThis.__alpasfarmCameraGatewayV2;
  globalThis.__cameraCountingClient = client;
}

const event = {
  session_id: '123e4567-e89b-42d3-a456-426614174000',
  event_key: '123e4567-e89b-42d3-a456-426614174001',
  tracking_id: 'T-017',
  animal_type: 'goat',
  direction: 'entry',
  event_type: 'ENTRY',
  crossing_direction: 'top-to-bottom',
  previous_side: 'top',
  current_side: 'bottom',
  previous_centroid: { x: 0.5, y: 0.4 },
  current_centroid: { x: 0.5, y: 0.7 },
  line_y: 0.55,
  crossing_margin: 0.03,
  frame_width: 640,
  frame_height: 480,
  minimum_displacement_px: 16,
  track_state: 'ACTIVE',
  validation_status: 'confirmed',
  confidence: 0.91,
  config_revision: 4,
};

test('does not acknowledge or apply a crossing when the database write fails', async () => {
  reset({ rpc: async () => ({ data: null, error: { message: 'database unavailable' } }) });

  await assert.rejects(
    persistCameraCountingCrossings('owner-1', [event]),
    /Could not persist camera crossings: database unavailable/,
  );
  assert.equal(getCameraGatewayState().events.length, 0);
  assert.equal(getCameraGatewayState().inMemoryDailyMetrics.entry_count, 0);
});

test('throttles camera heartbeat writes independently from preview frame rate', async () => {
  let heartbeatWrites = 0;
  reset({
    rpc: async (name) => {
      assert.equal(name, 'record_camera_gateway_heartbeat');
      heartbeatWrites += 1;
      return { data: null, error: null };
    },
  });

  await persistCameraGatewayHeartbeat('owner-1');
  await persistCameraGatewayHeartbeat('owner-1');
  assert.equal(heartbeatWrites, 1);

  getCameraGatewayState().lastCameraHeartbeatAttemptAt = Date.now() - 15_001;
  await persistCameraGatewayHeartbeat('owner-1');
  assert.equal(heartbeatWrites, 2);
});

test('does not acknowledge a crossing rejected by the database', async () => {
  reset({
    rpc: async () => ({
      error: null,
      data: [{ event_key: event.event_key, result: { accepted: false, reason: 'no_active_session' } }],
    }),
  });

  await assert.rejects(
    persistCameraCountingCrossings('owner-1', [event]),
    /was not accepted by the database/,
  );
  assert.equal(getCameraGatewayState().events.length, 0);
});

test('reports accepted-but-unrecorded database outcomes without counting them locally', async () => {
  reset({
    rpc: async () => ({
      error: null,
      data: [{ event_key: event.event_key, result: { accepted: true, reason: 'no_active_session' } }],
    }),
  });

  const result = await persistCameraCountingCrossingsWithStatus('owner-1', [event]);
  assert.deepEqual(result, {
    acknowledgedKeys: [event.event_key],
    notRecorded: [{ event_key: event.event_key, reason: 'no_active_session' }],
  });
  assert.equal(getCameraGatewayState().events.length, 0);
  assert.equal(getCameraGatewayState().inMemoryDailyMetrics.entry_count, 0);
});

test('applies only database-confirmed crossing progress', async () => {
  reset({
    rpc: async () => ({
      error: null,
      data: [{
        event_key: event.event_key,
        result: {
          accepted: true,
          duplicate: false,
          progress: {
            id: event.session_id,
            status: 'ONGOING',
            entered_goats: 1,
            entered_sheep: 0,
            entered_total: 1,
            inside_total: 1,
            missing_goats: 0,
            missing_sheep: 0,
            missing_total: 0,
          },
        },
      }],
    }),
  });

  assert.deepEqual(await persistCameraCountingCrossings('owner-1', [event]), [event.event_key]);
  const state = getCameraGatewayState();
  assert.equal(state.events.length, 1);
  assert.equal(state.inMemoryDailyMetrics.goat_entry_count, 1);
  assert.equal(state.activeSession.entered_total, 1);
  assert.equal(state.activeSession.inside_total, 1);
});

test('uses the database net occupancy after an exit without reducing cumulative entries', async () => {
  const entryProgress = {
    id: event.session_id,
    status: 'ONGOING',
    entered_total: 1,
    inside_total: 1,
    exit_event_count: 0,
  };
  const exitEvent = {
    ...event,
    event_key: '123e4567-e89b-42d3-a456-426614174002',
    direction: 'exit',
  };
  reset({
    rpc: async (_name, args) => ({
      error: null,
      data: [{
        event_key: args.p_events[0].event_key,
        result: {
          accepted: true,
          duplicate: false,
          progress: args.p_events[0].direction === 'exit'
            ? { ...entryProgress, inside_total: 0, exit_event_count: 1 }
            : entryProgress,
        },
      }],
    }),
  });

  await persistCameraCountingCrossings('owner-1', [event]);
  await persistCameraCountingCrossings('owner-1', [exitEvent]);
  const session = getCameraGatewayState().activeSession;
  assert.equal(session.entered_total, 1);
  assert.equal(session.inside_total, 0);
  assert.equal(session.exit_event_count, 1);
});

test('supports exit and re-entry while applying a crossing event only once', async () => {
  const sessionId = event.session_id;
  const persisted = new Set();
  const counts = { entered_total: 0, inside_total: 0, exit_event_count: 0 };
  reset({
    rpc: async (_name, args) => {
      const crossing = args.p_events[0];
      if (persisted.has(crossing.event_key)) {
        return {
          error: null,
          data: [{ event_key: crossing.event_key, result: { accepted: true, duplicate: true } }],
        };
      }
      persisted.add(crossing.event_key);
      if (crossing.direction === 'entry') {
        counts.entered_total += 1;
        counts.inside_total += 1;
      } else {
        counts.exit_event_count += 1;
        counts.inside_total -= 1;
      }
      return {
        error: null,
        data: [{
          event_key: crossing.event_key,
          result: {
            accepted: true,
            duplicate: false,
            progress: { id: sessionId, status: 'ONGOING', ...counts },
          },
        }],
      };
    },
  });

  const exitEvent = {
    ...event,
    event_key: '123e4567-e89b-42d3-a456-426614174002',
    direction: 'exit',
    event_type: 'EXIT',
  };
  const reentryEvent = {
    ...event,
    event_key: '123e4567-e89b-42d3-a456-426614174003',
  };
  await persistCameraCountingCrossings('owner-1', [event]);
  await persistCameraCountingCrossings('owner-1', [exitEvent]);
  await persistCameraCountingCrossings('owner-1', [reentryEvent]);
  await persistCameraCountingCrossings('owner-1', [reentryEvent]);

  const state = getCameraGatewayState();
  assert.equal(state.activeSession.entered_total, 2);
  assert.equal(state.activeSession.inside_total, 1);
  assert.equal(state.activeSession.exit_event_count, 1);
  assert.equal(state.events.length, 3);
  assert.equal(state.inMemoryDailyMetrics.entry_count, 2);
  assert.equal(state.inMemoryDailyMetrics.exit_count, 1);
});

test('loads and surfaces persisted occupancy anomaly records', async () => {
  const session = {
    id: event.session_id,
    status: 'ONGOING',
    inside_total: 2,
    required_total: 1,
    occupancy_anomaly_count: 0,
  };
  const eventRow = {
    id: 'event-1',
    event_key: event.event_key,
    direction: 'entry',
    occupancy_applied: true,
    occupancy_anomaly_reason: 'entry_exceeds_expected',
  };
  const query = (rows) => ({
    select() { return this; },
    eq() { return this; },
    in() { return this; },
    like() { return this; },
    order() { return this; },
    limit() { return Promise.resolve({ data: rows, error: null }); },
    then(resolve, reject) { return Promise.resolve({ data: rows, error: null }).then(resolve, reject); },
  });
  reset({
    rpc: async (name) => ({
      data: name === 'list_camera_counting_session_progress' ? [session] : null,
      error: null,
    }),
    from: (table) => query(
      table === 'counting_sessions'
        ? [{ id: session.id, occupancy_anomaly_count: 1 }]
        : table === 'counting_session_events' ? [eventRow] : [],
    ),
  });

  const overview = await loadCameraCountingOverview('owner-1');
  assert.equal(overview.sessions[0].occupancy_anomaly_count, 1);
  assert.equal(overview.events[0].occupancy_applied, true);
  assert.equal(overview.events[0].occupancy_anomaly_reason, 'entry_exceeds_expected');
});

test('archives and restores only finalized sessions using owner-scoped updates', async () => {
  const updates = [];
  reset({
    from: (table) => ({
      update(values) {
        updates.push({ table, values, filters: [] });
        return this;
      },
      eq(column, value) {
        updates.at(-1)?.filters.push([column, value]);
        return this;
      },
      neq(column, value) {
        updates.at(-1)?.filters.push([column, value]);
        return this;
      },
      is(column, value) {
        updates.at(-1)?.filters.push([column, 'is', value]);
        return this;
      },
      not(column, operator, value) {
        updates.at(-1)?.filters.push([column, 'not', operator, value]);
        return this;
      },
      select() { return this; },
      maybeSingle: async () => ({ data: { id: event.session_id }, error: null }),
    }),
  });

  await setCameraCountingSessionArchived('owner-1', event.session_id, true);
  await setCameraCountingSessionArchived('owner-1', event.session_id, false);

  assert.deepEqual(updates.map(({ values }) => values.archived_at === null), [false, true]);
  assert.deepEqual(updates[0].filters, [
    ['id', event.session_id],
    ['user_id', 'owner-1'],
    ['session_type', 'OVERNIGHT_RETURN'],
    ['status', 'ONGOING'],
    ['archived_at', 'is', null],
  ]);
});

test('rejects attempts to archive an ongoing session and does not change it', async () => {
  const updates = [];
  let lookupFilters = [];
  reset({
    from: () => {
      let isUpdate = false;
      return {
        update(values) {
          isUpdate = true;
          updates.push({ values, filters: [] });
          return this;
        },
        eq(column, value) {
          if (isUpdate) updates.at(-1).filters.push([column, value]);
          else lookupFilters.push([column, value]);
          return this;
        },
        neq(column, value) {
          updates.at(-1).filters.push([column, value]);
          return this;
        },
        is(column, value) {
          updates.at(-1).filters.push([column, 'is', value]);
          return this;
        },
        not(column, operator, value) {
          updates.at(-1).filters.push([column, 'not', operator, value]);
          return this;
        },
        select() { return this; },
        maybeSingle: async () => isUpdate
          ? { data: null, error: null }
          : { data: { id: event.session_id, status: 'ONGOING' }, error: null },
      };
    },
  });

  await assert.rejects(
    setCameraCountingSessionArchived('owner-1', event.session_id, true),
    /ongoing camera counting session cannot be archived/,
  );
  assert.equal(updates.length, 1);
  assert.equal(typeof updates[0].values.archived_at, 'string');
  assert.deepEqual(updates[0].filters.slice(-2), [
    ['status', 'ONGOING'],
    ['archived_at', 'is', null],
  ]);
  assert.deepEqual(lookupFilters, [['id', event.session_id], ['user_id', 'owner-1'], ['session_type', 'OVERNIGHT_RETURN']]);
});

test('preserves unclassified motion events without inflating species totals', async () => {
  const unknownEvent = {
    ...event,
    event_key: '123e4567-e89b-42d3-a456-426614174003',
    animal_type: 'unknown',
  };
  reset({
    rpc: async (_name, args) => ({
      error: null,
      data: [{
        event_key: args.p_events[0].event_key,
        result: {
          accepted: true,
          duplicate: false,
          progress: {
            id: unknownEvent.session_id,
            status: 'ONGOING',
            entered_goats: 0,
            entered_sheep: 0,
            entered_total: 1,
            inside_total: 1,
            exit_event_count: 0,
          },
        },
      }],
    }),
  });

  await persistCameraCountingCrossings('owner-1', [unknownEvent]);
  const state = getCameraGatewayState();
  assert.equal(state.events[0].animal_type, 'unknown');
  assert.equal(state.inMemoryDailyMetrics.entry_count, 1);
  assert.equal(state.inMemoryDailyMetrics.goat_entry_count, 0);
  assert.equal(state.inMemoryDailyMetrics.sheep_entry_count, 0);
  assert.equal(state.inMemoryDailyMetrics.recent_crossings.length, 0);
});

test('does not create a fake one-animal session when database session creation fails', async () => {
  reset({ rpc: async () => ({ data: null, error: { message: 'registered animals unavailable' } }) });

  await assert.rejects(startCameraCountingSession('owner-1', 12), /registered animals unavailable/);
  assert.equal(getCameraGatewayState().activeSession, null);
  assert.equal(getCameraGatewayState().sessions.length, 0);
});

test('requires configured database access to load counting sessions', async () => {
  reset(null);
  await assert.rejects(loadCameraCountingOverview('owner-1'), /database access is not configured/);
});

test('does not locally cancel a counting session when the database write fails', async () => {
  reset({ rpc: async () => ({ error: { message: 'database unavailable' } }) });
  const state = getCameraGatewayState();
  state.activeSession = { id: event.session_id, status: 'ONGOING' };
  state.sessions = [{ id: event.session_id, status: 'ONGOING' }];

  await assert.rejects(
    finishCameraCountingSession('owner-1', event.session_id, 'CANCELLED'),
    /Could not finish camera counting session: database unavailable/,
  );
  assert.equal(state.activeSession?.id, event.session_id);
  assert.equal(state.sessions[0].status, 'ONGOING');
});

test('updates local counting state only after database cancellation succeeds', async () => {
  reset({ rpc: async () => ({ error: null }) });
  const state = getCameraGatewayState();
  state.activeSession = { id: event.session_id, status: 'ONGOING' };
  state.sessions = [{ id: event.session_id, status: 'ONGOING' }];

  await finishCameraCountingSession('owner-1', event.session_id, 'CANCELLED');
  assert.equal(state.activeSession, null);
  assert.equal(state.sessions[0].status, 'CANCELLED');
  assert.equal(typeof state.sessions[0].ended_at, 'string');
});

test('links a successful local counting session to the signed-in owner', async () => {
  const previousOwner = process.env.CAMERA_OWNER_USER_ID;
  delete process.env.CAMERA_OWNER_USER_ID;
  try {
    reset({ rpc: async () => ({ data: { session_id: event.session_id }, error: null }) });
    assert.equal(await startCameraCountingSession('signed-in-farm-owner', 12), event.session_id);
    assert.equal(cameraGatewayOwnerId(), 'signed-in-farm-owner');
  } finally {
    if (previousOwner === undefined) delete process.env.CAMERA_OWNER_USER_ID;
    else process.env.CAMERA_OWNER_USER_ID = previousOwner;
  }
});

test('uses the active farm owner for local gateway requests unless production owner is configured', () => {
  reset(null);
  const state = getCameraGatewayState();
  state.cameraOwnerId = 'signed-in-farm-owner';
  assert.equal(cameraGatewayOwnerId(), 'signed-in-farm-owner');

  const previousOwner = process.env.CAMERA_OWNER_USER_ID;
  process.env.CAMERA_OWNER_USER_ID = 'configured-production-owner';
  assert.equal(cameraGatewayOwnerId(), 'configured-production-owner');
  if (previousOwner === undefined) delete process.env.CAMERA_OWNER_USER_ID;
  else process.env.CAMERA_OWNER_USER_ID = previousOwner;
});

test('archives and restores counting sessions via activity_logs fallback when archived_at column is absent', async () => {
  const ownerId = '11111111-1111-4111-8111-111111111111';
  const sessionId = event.session_id;
  const activityRows = [];

  const mockBuilder = (table) => {
    const state = { filters: {}, isUpdate: false, isInsert: false, payload: null, selectCols: '' };
    const builder = {
      select(cols) { state.selectCols = String(cols ?? ''); return builder; },
      update(payload) { state.isUpdate = true; state.payload = payload; return builder; },
      insert(payload) { state.isInsert = true; state.payload = payload; return builder; },
      eq(col, val) { state.filters[col] = val; return builder; },
      neq(col, val) { state.filters[`neq:${col}`] = val; return builder; },
      in() { return builder; },
      is() { return builder; },
      not() { return builder; },
      order() { return builder; },
      limit() { return builder; },
      maybeSingle() { return Promise.resolve(resolveQuery()); },
      then(onFulfilled, onRejected) {
        return Promise.resolve(resolveQuery()).then(onFulfilled, onRejected);
      },
    };

    function resolveQuery() {
      if (table === 'counting_sessions') {
        if (state.isUpdate || state.selectCols.includes('archived_at')) {
          return { data: null, error: { code: '42703', message: 'column counting_sessions.archived_at does not exist' } };
        }
        return { data: { id: sessionId, status: 'ENDED', occupancy_anomaly_count: 0 }, error: null };
      }
      if (table === 'activity_logs') {
        if (state.isInsert) {
          activityRows.unshift({
            ...state.payload,
            created_at: new Date().toISOString(),
          });
          return { data: state.payload, error: null };
        }
        return {
          data: activityRows.filter((r) => !state.filters.entity_id || r.entity_id === state.filters.entity_id),
          error: null,
        };
      }
      return { data: [], error: null };
    }

    return builder;
  };

  reset({
    rpc: async (name) => {
      if (name === 'list_camera_counting_session_progress') {
        return {
          data: [{ id: sessionId, user_id: ownerId, status: 'ENDED', started_at: '2026-10-01T10:00:00Z' }],
          error: null,
        };
      }
      return { data: null, error: null };
    },
    from: mockBuilder,
  });

  await setCameraCountingSessionArchived(ownerId, sessionId, true);
  let overview = await loadCameraCountingOverview(ownerId);
  assert.equal(Boolean(overview.sessions[0].archived_at), true);

  await setCameraCountingSessionArchived(ownerId, sessionId, false);
  overview = await loadCameraCountingOverview(ownerId);
  assert.equal(overview.sessions[0].archived_at, null);
});

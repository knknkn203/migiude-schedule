import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const codeGsPath = path.resolve(__dirname, '../Code.gs');
const codeSource = fs.readFileSync(codeGsPath, 'utf8');

function loadGasContext() {
  const ctx = {
    Date,
    Math,
    Array,
    Object,
    String,
    Number,
    RegExp,
    Error,
    parseInt
  };
  vm.createContext(ctx);
  vm.runInContext(codeSource, ctx);
  return ctx;
}

const gas = loadGasContext();
const cfg = gas.CONFIG;
// 自動判定テスト用（MANUAL_MONTHS 無効・平日のみ・祝日除外あり）
const autoWeekdayCfg = {
  ...cfg,
  WORKDAYS: [1, 2, 3, 4, 5],
  EXCLUDE_JAPAN_HOLIDAYS: true,
  MANUAL_MONTHS: {}
};

// 基準日: 2026-12-01 (火)
const todayStart = new Date(2026, 11, 1, 0, 0, 0, 0);

function makeEvent(y, m, d, sh, sm, eh, em) {
  return {
    startMs: new Date(y, m - 1, d, sh, sm, 0, 0).getTime(),
    endMs: new Date(y, m - 1, d, eh, em, 0, 0).getTime(),
    isAllDay: false
  };
}

function makeAllDay(y, m, d, days = 1) {
  return {
    startMs: new Date(y, m - 1, d, 0, 0, 0, 0).getTime(),
    endMs: new Date(y, m - 1, d + days, 0, 0, 0, 0).getTime(),
    isAllDay: true
  };
}

test('予定なしの平日は full (◯ 終日OK)', () => {
  const res = gas.evaluateDayAvailability(2026, 12, 2, todayStart, [], {}, autoWeekdayCfg);
  assert.equal(res.status, 'full');
  assert.equal(res.date, '2026-12-02');
  assert.equal(res.weekdayLabel, '水');
});

test('午前のみ予定がある場合は afternoon (△ 午後OK)', () => {
  const events = [makeEvent(2026, 12, 2, 10, 0, 11, 0)];
  const res = gas.evaluateDayAvailability(2026, 12, 2, todayStart, events, {}, autoWeekdayCfg);
  assert.equal(res.status, 'afternoon');
});

test('午後のみ予定がある場合は morning (△ 午前OK)', () => {
  const events = [makeEvent(2026, 12, 2, 15, 0, 16, 0)];
  const res = gas.evaluateDayAvailability(2026, 12, 2, todayStart, events, {}, autoWeekdayCfg);
  assert.equal(res.status, 'morning');
});

test('バッファ境界: 12:30終了 + 30分バッファ = 13:00 なので午後は空き', () => {
  const events = [makeEvent(2026, 12, 2, 11, 0, 12, 30)];
  const res = gas.evaluateDayAvailability(2026, 12, 2, todayStart, events, {}, autoWeekdayCfg);
  assert.equal(res.status, 'afternoon');
});

test('バッファ境界: 12:31終了 + 30分バッファ = 13:01 なので午後にも干渉し busy', () => {
  const events = [makeEvent(2026, 12, 2, 11, 0, 12, 31)];
  const res = gas.evaluateDayAvailability(2026, 12, 2, todayStart, events, {}, autoWeekdayCfg);
  assert.equal(res.status, 'busy');
});

test('単日・複数日の終日予定は busy', () => {
  const single = [makeAllDay(2026, 12, 3, 1)];
  assert.equal(gas.evaluateDayAvailability(2026, 12, 3, todayStart, single, {}, autoWeekdayCfg).status, 'busy');
  assert.equal(gas.evaluateDayAvailability(2026, 12, 4, todayStart, single, {}, autoWeekdayCfg).status, 'full');

  const multi = [makeAllDay(2026, 12, 2, 3)]; // 12/2, 12/3, 12/4
  assert.equal(gas.evaluateDayAvailability(2026, 12, 2, todayStart, multi, {}, autoWeekdayCfg).status, 'busy');
  assert.equal(gas.evaluateDayAvailability(2026, 12, 3, todayStart, multi, {}, autoWeekdayCfg).status, 'busy');
  assert.equal(gas.evaluateDayAvailability(2026, 12, 4, todayStart, multi, {}, autoWeekdayCfg).status, 'busy');
  assert.equal(gas.evaluateDayAvailability(2026, 12, 5, todayStart, multi, {}, autoWeekdayCfg).status, 'closed'); // 土曜
});

test('土日および祝日は closed（平日のみ設定時）', () => {
  // 2026-12-05 (土), 2026-12-06 (日)
  assert.equal(gas.evaluateDayAvailability(2026, 12, 5, todayStart, [], {}, autoWeekdayCfg).status, 'closed');
  assert.equal(gas.evaluateDayAvailability(2026, 12, 6, todayStart, [], {}, autoWeekdayCfg).status, 'closed');

  // 祝日（平日だが holidaySet に含まれる）
  const holidays = { '2026-12-02': true };
  const res = gas.evaluateDayAvailability(2026, 12, 2, todayStart, [], holidays, autoWeekdayCfg);
  assert.equal(res.status, 'closed');
  assert.equal(res.isHoliday, true);
});

test('本番 CONFIG の 2026年12月 MANUAL_MONTHS が指定通りに判定される', () => {
  assert.equal(gas.evaluateDayAvailability(2026, 12, 2, todayStart, [], {}, cfg).status, 'busy'); // 未指定
  assert.equal(gas.evaluateDayAvailability(2026, 12, 3, todayStart, [], {}, cfg).status, 'full'); // 12/3 終日OK
  assert.equal(gas.evaluateDayAvailability(2026, 12, 5, todayStart, [], {}, cfg).status, 'afternoon'); // 12/5(土) 昼から
  assert.equal(gas.evaluateDayAvailability(2026, 12, 6, todayStart, [], {}, cfg).status, 'full'); // 12/6(日) 終日OK
  assert.equal(gas.evaluateDayAvailability(2026, 12, 7, todayStart, [], {}, cfg).status, 'busy'); // 未指定
  assert.equal(gas.evaluateDayAvailability(2026, 12, 31, todayStart, [], {}, cfg).status, 'full'); // 12/31 終日OK

  // 12/5 午後にすでに仮予定が入った場合は自動で busy に変わる
  const booked = [makeEvent(2026, 12, 5, 14, 0, 16, 0)];
  assert.equal(gas.evaluateDayAvailability(2026, 12, 5, todayStart, booked, {}, cfg).status, 'busy');
});

test('当日（MIN_LEAD_DAYS=1）と過去日は past', () => {
  assert.equal(gas.evaluateDayAvailability(2026, 12, 1, todayStart, [], {}, cfg).status, 'past');
  assert.equal(gas.evaluateDayAvailability(2026, 11, 30, todayStart, [], {}, cfg).status, 'past');
});

test('isSlotAllowed_ は状態とスロットの組み合わせを正しく判定する', () => {
  assert.equal(gas.isSlotAllowed_('full', 'full'), true);
  assert.equal(gas.isSlotAllowed_('full', 'morning'), true);
  assert.equal(gas.isSlotAllowed_('full', 'afternoon'), true);
  assert.equal(gas.isSlotAllowed_('morning', 'morning'), true);
  assert.equal(gas.isSlotAllowed_('morning', 'afternoon'), false);
  assert.equal(gas.isSlotAllowed_('morning', 'full'), false);
  assert.equal(gas.isSlotAllowed_('afternoon', 'afternoon'), true);
  assert.equal(gas.isSlotAllowed_('afternoon', 'morning'), false);
  assert.equal(gas.isSlotAllowed_('busy', 'full'), false);
});

test('validateSubmissionPayload_ の正常系・異常系', () => {
  const valid = {
    company: '株式会社サンプル',
    name: '山田 太郎',
    note: '14時希望',
    selections: [
      { date: '2026-12-02', slot: 'full', timeNote: '10:00〜12:00' },
      { date: '2026-12-03', slot: 'afternoon', timeNote: '14時以降' }
    ]
  };
  assert.doesNotThrow(() => gas.validateSubmissionPayload_(valid, cfg));

  // 重複日付
  assert.throws(() =>
    gas.validateSubmissionPayload_(
      { ...valid, selections: [{ date: '2026-12-02', slot: 'full' }, { date: '2026-12-02', slot: 'morning' }] },
      cfg
    )
  );

  // 会社名なし
  assert.throws(() => gas.validateSubmissionPayload_({ ...valid, company: '' }, cfg));

  // 6件（上限5件超過）
  assert.throws(() =>
    gas.validateSubmissionPayload_(
      {
        ...valid,
        selections: [
          { date: '2026-12-02', slot: 'full' },
          { date: '2026-12-03', slot: 'full' },
          { date: '2026-12-04', slot: 'full' },
          { date: '2026-12-07', slot: 'full' },
          { date: '2026-12-08', slot: 'full' },
          { date: '2026-12-09', slot: 'full' }
        ]
      },
      cfg
    )
  );
});

test('parseTimeRangeFromNote_ は様々な日本語・記号の時間表記を正確に解釈する', () => {
  const toPlain = (obj) => (obj ? { ...obj } : obj);
  assert.deepEqual(toPlain(gas.parseTimeRangeFromNote_('14:00〜16:00', 'full', cfg)), {
    startHour: 14, startMin: 0, endHour: 16, endMin: 0
  });
  assert.deepEqual(toPlain(gas.parseTimeRangeFromNote_('１０：３０－１２：００希望', 'full', cfg)), {
    startHour: 10, startMin: 30, endHour: 12, endMin: 0
  });
  assert.deepEqual(toPlain(gas.parseTimeRangeFromNote_('14時半〜16時', 'full', cfg)), {
    startHour: 14, startMin: 30, endHour: 16, endMin: 0
  });
  assert.deepEqual(toPlain(gas.parseTimeRangeFromNote_('午後2時〜4時', 'full', cfg)), {
    startHour: 14, startMin: 0, endHour: 16, endMin: 0
  });
  assert.deepEqual(toPlain(gas.parseTimeRangeFromNote_('15時以降', 'afternoon', cfg)), {
    startHour: 15, startMin: 0, endHour: 17, endMin: 0
  });
  assert.deepEqual(toPlain(gas.parseTimeRangeFromNote_('17:00〜', 'afternoon', cfg)), {
    startHour: 17, startMin: 0, endHour: 18, endMin: 0
  });
  // 時刻が書かれていない場合は null（枠のデフォルトにフォールバック）
  assert.equal(gas.parseTimeRangeFromNote_('いつでも大丈夫です', 'full', cfg), null);
  assert.equal(gas.parseTimeRangeFromNote_('', 'full', cfg), null);
});

test('buildSlotDateRange_ は希望時間があればその時刻、無ければ枠デフォルトを使う', () => {
  const parts = { year: 2026, month: 12, day: 10 };
  const custom = gas.buildSlotDateRange_(parts, 'full', cfg, '13:30〜15:00');
  assert.equal(custom.start.getHours(), 13);
  assert.equal(custom.start.getMinutes(), 30);
  assert.equal(custom.end.getHours(), 15);
  assert.equal(custom.end.getMinutes(), 0);

  const fallback = gas.buildSlotDateRange_(parts, 'afternoon', cfg, '');
  assert.equal(fallback.start.getHours(), 13);
  assert.equal(fallback.end.getHours(), 18);
});

/**
 * MIGIUDE 空き日カレンダー＆希望日フォーム（Google Apps Script）
 *
 * 社長の Google カレンダーから空き日（◯:終日OK / △:午前・午後OK / ×:予定あり）を
 * クライアントへ公開し、希望日を受け付けてカレンダーへ【仮】登録＋メール通知を行います。
 *
 * プライバシー保護:
 *   クライアント画面へは予定のタイトル・詳細を一切返さず、
 *   日付ごとの状態（full / morning / afternoon / busy / closed / past）のみ返します。
 */

var CONFIG = {
  // 読み取り・仮登録に使う Google カレンダー ID（通常は 'primary' でOK）
  CALENDAR_ID: 'primary',

  // 仮登録先のカレンダー名（名前にこの文字を含むカレンダーがあればそちらへ登録。無ければ CALENDAR_ID へフォールバック）
  TARGET_CALENDAR_NAME: 'EPIC',

  // 仮登録する予定のイベント色（空なら EPIC カレンダー自体の赤色をそのまま使用）
  EVENT_COLOR: '',

  // 希望日が届いたときの通知先メールアドレス（空文字ならデプロイした本人のメールへ送信）
  NOTIFY_EMAIL: '',

  // クライアントへ受付完了の自動返信メールを送るか（メール入力欄なしのため false）
  SEND_CLIENT_CONFIRMATION: false,

  // ブランド名・ページ表示名
  BRAND_NAME: 'MIGIUDE',
  PAGE_TITLE: '空き状況・日程ご希望フォーム',

  // 稼働曜日（0=日, 1=月, 2=火, 3=水, 4=木, 5=金, 6=土）※土日も含めて開放
  WORKDAYS: [0, 1, 2, 3, 4, 5, 6],

  // 日本の祝日を休業日（選択不可）として扱うか
  EXCLUDE_JAPAN_HOLIDAYS: false,
  JAPAN_HOLIDAY_CALENDAR_ID: 'ja.japanese#holiday@group.v.calendar.google.com',

  // 特定月の手動指定（指定した月はこの一覧を優先し、未指定の月は Google カレンダーから自動判定）
  // 値: 'full'（◯ 終日OK） / 'morning'（△ 午前OK） / 'afternoon'（△ 午後OK）
  // リストに無い日は 'busy'（×）になります
  MANUAL_MONTHS: {
    '2026-12': {
      '2026-12-03': 'full',
      '2026-12-04': 'full',
      '2026-12-05': 'afternoon',
      '2026-12-06': 'full',
      '2026-12-08': 'full',
      '2026-12-09': 'full',
      '2026-12-10': 'full',
      '2026-12-11': 'full',
      '2026-12-13': 'full',
      '2026-12-15': 'full',
      '2026-12-16': 'full',
      '2026-12-17': 'full',
      '2026-12-21': 'full',
      '2026-12-22': 'full',
      '2026-12-24': 'full',
      '2026-12-25': 'full',
      '2026-12-26': 'full',
      '2026-12-27': 'full',
      '2026-12-28': 'full',
      '2026-12-30': 'full',
      '2026-12-31': 'full'
    }
  },

  // 午前・午後の時間帯（24時間表記）
  MORNING_START_HOUR: 9,
  MORNING_END_HOUR: 13,
  AFTERNOON_START_HOUR: 13,
  AFTERNOON_END_HOUR: 18,

  // 予定の前後バッファ（分）。移動や準備時間を確保したい場合に設定
  BUFFER_MINUTES: 30,

  // 何日後から受付するか（1 = 翌日から、0 = 当日から）
  MIN_LEAD_DAYS: 1,

  // 当月から何か月先まで表示するか（例: 2 = 当月・翌月・翌々月の3か月分）
  MAX_MONTHS_AHEAD: 2,

  // 特定月だけに固定表示したい場合に設定（通常モードに戻すときは null）
  FIXED_MONTH: { year: 2026, month: 12 },

  // 1回の送信で選べる最大日数
  MAX_SELECTIONS: 5,

  // 仮登録イベントのタイトル接頭辞
  PROVISIONAL_PREFIX: '【仮】',

  // タイトルにこれらの文字列を含む予定は「空き」として無視する（例: ['メモ', 'リマインダー']）
  IGNORE_KEYWORDS: [],

  // タイムゾーン
  TIMEZONE: 'Asia/Tokyo'
};

/**
 * Webアプリのエントリーポイント
 * - ?action=availability が指定された場合は JSON API として空き状況を返す（外部フロントエンド用）
 * - パラメータなしの場合は GAS 直接表示用の Index.html を返す
 */
function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  if (params.action === 'availability') {
    try {
      var data = getMonthAvailability(params.year, params.month);
      data.brandName = CONFIG.BRAND_NAME;
      data.pageTitle = CONFIG.PAGE_TITLE;
      data.isFixedMonth = !!CONFIG.FIXED_MONTH;
      data.fixedYear = CONFIG.FIXED_MONTH ? CONFIG.FIXED_MONTH.year : null;
      data.fixedMonth = CONFIG.FIXED_MONTH ? CONFIG.FIXED_MONTH.month : null;
      return jsonResponse_({ ok: true, data: data });
    } catch (err) {
      return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  }

  var template = HtmlService.createTemplateFromFile('Index');
  template.brandName = CONFIG.BRAND_NAME;
  template.pageTitle = CONFIG.PAGE_TITLE;
  template.maxSelections = CONFIG.MAX_SELECTIONS;
  template.maxMonthsAhead = CONFIG.MAX_MONTHS_AHEAD;
  template.fixedYear = CONFIG.FIXED_MONTH ? CONFIG.FIXED_MONTH.year : '';
  template.fixedMonth = CONFIG.FIXED_MONTH ? CONFIG.FIXED_MONTH.month : '';
  template.morningLabel = CONFIG.MORNING_START_HOUR + ':00〜' + CONFIG.MORNING_END_HOUR + ':00';
  template.afternoonLabel = CONFIG.AFTERNOON_START_HOUR + ':00〜' + CONFIG.AFTERNOON_END_HOUR + ':00';

  return template
    .evaluate()
    .setTitle(CONFIG.PAGE_TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * 外部フロントエンド（Vercel 等）からの希望日送信を受け付ける JSON API
 * CORS プリフライトを避けるため Content-Type: text/plain で JSON 文字列を受け取る
 */
function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var payload = JSON.parse(raw);
    var result = submitRequest(payload);
    return jsonResponse_(result);
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 指定年月の空き状況一覧を返す（クライアントから google.script.run で呼ばれる）
 * @param {number} year  例: 2026
 * @param {number} month 1〜12
 */
function getMonthAvailability(year, month) {
  var now = new Date();
  var reqYear = CONFIG.FIXED_MONTH ? CONFIG.FIXED_MONTH.year : (parseInt(year, 10) || now.getFullYear());
  var reqMonth = CONFIG.FIXED_MONTH ? CONFIG.FIXED_MONTH.month : (parseInt(month, 10) || (now.getMonth() + 1));

  if (reqMonth < 1 || reqMonth > 12) {
    throw new Error('月の指定が不正です。');
  }

  // 表示許可範囲チェック（FIXED_MONTH が無い場合のみ当月〜MAX_MONTHS_AHEADか月先）
  if (!CONFIG.FIXED_MONTH) {
    var currentYM = now.getFullYear() * 12 + now.getMonth();
    var reqYM = reqYear * 12 + (reqMonth - 1);
    if (reqYM < currentYM || reqYM > currentYM + CONFIG.MAX_MONTHS_AHEAD) {
      throw new Error('表示可能な期間外です。');
    }
  }

  var monthStart = new Date(reqYear, reqMonth - 1, 1, 0, 0, 0, 0);
  var monthEnd = new Date(reqYear, reqMonth, 1, 0, 0, 0, 0);
  var rawEvents = getEventsAcrossCalendars_(monthStart, monthEnd);
  var normalizedEvents = normalizeGasEvents_(rawEvents, CONFIG);
  var holidaySet = getJapanHolidaySet_(monthStart, monthEnd, CONFIG);

  var daysInMonth = new Date(reqYear, reqMonth, 0).getDate();
  var todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  var days = [];

  for (var d = 1; d <= daysInMonth; d++) {
    var result = evaluateDayAvailability(reqYear, reqMonth, d, todayStart, normalizedEvents, holidaySet, CONFIG);
    days.push(result);
  }

  return {
    year: reqYear,
    month: reqMonth,
    days: days,
    morningLabel: CONFIG.MORNING_START_HOUR + ':00〜' + CONFIG.MORNING_END_HOUR + ':00',
    afternoonLabel: CONFIG.AFTERNOON_START_HOUR + ':00〜' + CONFIG.AFTERNOON_END_HOUR + ':00',
    maxSelections: CONFIG.MAX_SELECTIONS,
    maxMonthsAhead: CONFIG.MAX_MONTHS_AHEAD
  };
}

/**
 * クライアントからの希望日送信を受け付ける
 * @param {Object} payload
 *   - company: string
 *   - name: string
 *   - email: string
 *   - note: string
 *   - selections: Array<{ date: 'YYYY-MM-DD', slot: 'full' | 'morning' | 'afternoon' }>
 */
function submitRequest(payload) {
  validateSubmissionPayload_(payload, CONFIG);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Error('ただいま混み合っています。少し時間をおいて再度お試しください。');
  }

  try {
    var calendar = getTargetCalendar_();
    var now = new Date();
    var todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    var selections = payload.selections;

    // 選択された全日程について、最新カレンダーで再検証
    var verified = [];
    for (var i = 0; i < selections.length; i++) {
      var item = selections[i];
      var parts = parseDateString_(item.date);
      var dayStart = new Date(parts.year, parts.month - 1, parts.day, 0, 0, 0, 0);
      var dayEnd = new Date(parts.year, parts.month - 1, parts.day + 1, 0, 0, 0, 0);

      var dayEvents = normalizeGasEvents_(getEventsAcrossCalendars_(dayStart, dayEnd), CONFIG);
      var holidaySet = getJapanHolidaySet_(dayStart, dayEnd, CONFIG);
      var availability = evaluateDayAvailability(
        parts.year,
        parts.month,
        parts.day,
        todayStart,
        dayEvents,
        holidaySet,
        CONFIG
      );

      if (!isSlotAllowed_(availability.status, item.slot)) {
        throw new Error(
          item.date + ' はすでに予定が埋まったか受付対象外です。ページを再読み込みして別の日程をお選びください。'
        );
      }

      verified.push({
        date: item.date,
        slot: item.slot,
        timeNote: item.timeNote ? String(item.timeNote).trim() : '',
        parts: parts,
        weekdayLabel: availability.weekdayLabel
      });
    }

    // 希望日リストのテキスト整形（順位表記なし・日ごとの希望時間帯メモ付き）
    var summaryLines = verified.map(function (v) {
      var detail = slotToLabel_(v.slot, CONFIG);
      if (v.timeNote) {
        detail += ' / 希望時間: ' + v.timeNote;
      }
      return '・' + formatDisplayDate_(v.date, v.weekdayLabel) + '（' + detail + '）';
    });

    var company = String(payload.company).trim();
    var name = String(payload.name).trim();
    var email = payload.email ? String(payload.email).trim() : '';
    var note = payload.note ? String(payload.note).trim() : '';

    // Google カレンダーへ仮登録
    var createdEventIds = [];
    for (var j = 0; j < verified.length; j++) {
      var v = verified[j];
      var range = buildSlotDateRange_(v.parts, v.slot, CONFIG, v.timeNote);
      var timeSuffix = v.timeNote ? '（' + v.timeNote + '）' : '';
      var title = CONFIG.PROVISIONAL_PREFIX + company + ' ' + name + '様' + timeSuffix;
      var descLines = [
        '【' + CONFIG.BRAND_NAME + ' 空き日フォームより受付】',
        '会社名: ' + company,
        'お名前: ' + name
      ];
      if (v.timeNote) {
        descLines.push('この日の希望時間帯: ' + v.timeNote);
      }
      descLines.push('');
      descLines.push('--- ご希望日程 ---');
      descLines.push(summaryLines.join('\n'));
      descLines.push('');
      descLines.push('--- ご相談内容・メモ ---');
      descLines.push(note || '（記入なし）');

      var created = calendar.createEvent(title, range.start, range.end, {
        description: descLines.join('\n')
      });
      if (CONFIG.EVENT_COLOR && typeof CalendarApp !== 'undefined' && CalendarApp.EventColor && CalendarApp.EventColor[CONFIG.EVENT_COLOR]) {
        created.setColor(CalendarApp.EventColor[CONFIG.EVENT_COLOR]);
      }
      createdEventIds.push(created.getId());
    }

    // 社長へメール通知
    var ownerEmail = CONFIG.NOTIFY_EMAIL || Session.getActiveUser().getEmail();
    if (ownerEmail) {
      var ownerSubject = '【' + CONFIG.BRAND_NAME + '】' + company + ' ' + name + '様より日程希望が届きました';
      var ownerBody = [
        company + ' ' + name + '様より、空き日フォームから日程のご希望が届きました。',
        'Google カレンダーへ「' + CONFIG.PROVISIONAL_PREFIX + '」として仮登録済みです。',
        '',
        '■ ご希望日程',
        summaryLines.join('\n'),
        '',
        '■ お客様情報',
        '会社名: ' + company,
        'お名前: ' + name,
        '',
        '■ ご相談内容・メモ',
        note || '（記入なし）',
        '',
        '※日程が確定しましたら、不要な仮予定を削除しクライアントへ確定のご連絡をお願いします。'
      ].join('\n');

      var mailOptions = {
        to: ownerEmail,
        subject: ownerSubject,
        body: ownerBody
      };
      if (email) {
        mailOptions.replyTo = email;
      }
      MailApp.sendEmail(mailOptions);
    }

    // クライアントへ受付完了メール（自動返信）
    if (CONFIG.SEND_CLIENT_CONFIRMATION && email) {
      var clientSubject = '【' + CONFIG.BRAND_NAME + '】日程ご希望を受け付けました';
      var clientBody = [
        company + ' ' + name + '様',
        '',
        '日程のご希望をお送りいただきありがとうございます。',
        '以下の内容で受け付けました。確認のうえ、改めて確定のご連絡を差し上げます。',
        '',
        '■ ご希望日程',
        summaryLines.join('\n'),
        '',
        '■ ご相談内容・メモ',
        note || '（記入なし）',
        '',
        '---',
        CONFIG.BRAND_NAME
      ].join('\n');

      MailApp.sendEmail({
        to: email,
        subject: clientSubject,
        body: clientBody
      });
    }

    return {
      ok: true,
      summaryLines: summaryLines,
      createdCount: createdEventIds.length
    };
  } finally {
    lock.releaseLock();
  }
}

/* ==========================================================================
 * 以下、純粋ロジック（Node.js テストからも検証可能）
 * ========================================================================== */

/**
 * 1日分の空き状況を判定する純粋関数
 * @param {number} year
 * @param {number} month 1〜12
 * @param {number} day 1〜31
 * @param {Date} todayStart 当日 00:00:00
 * @param {Array<{startMs:number, endMs:number, isAllDay:boolean}>} events
 * @param {Object<string, boolean>} holidaySet 'YYYY-MM-DD' -> true
 * @param {Object} cfg
 */
function evaluateDayAvailability(year, month, day, todayStart, events, holidaySet, cfg) {
  var dateObj = new Date(year, month - 1, day, 0, 0, 0, 0);
  var dateStr = formatDateKey_(year, month, day);
  var dow = dateObj.getDay();
  var weekdayLabels = ['日', '月', '火', '水', '木', '金', '土'];
  var weekdayLabel = weekdayLabels[dow];

  // 最小リードタイム（例: MIN_LEAD_DAYS=1 なら明日以降のみ受付）
  var minAcceptDate = new Date(
    todayStart.getFullYear(),
    todayStart.getMonth(),
    todayStart.getDate() + (cfg.MIN_LEAD_DAYS || 0),
    0, 0, 0, 0
  );

  if (dateObj.getTime() < minAcceptDate.getTime()) {
    return {
      date: dateStr,
      day: day,
      dow: dow,
      weekdayLabel: weekdayLabel,
      status: 'past',
      isHoliday: !!(holidaySet && holidaySet[dateStr])
    };
  }

  var isHoliday = !!(holidaySet && holidaySet[dateStr]);
  if (cfg.WORKDAYS.indexOf(dow) === -1 || (cfg.EXCLUDE_JAPAN_HOLIDAYS && isHoliday)) {
    return {
      date: dateStr,
      day: day,
      dow: dow,
      weekdayLabel: weekdayLabel,
      status: 'closed',
      isHoliday: isHoliday
    };
  }

  // 特定月の手動指定がある場合はそちらを優先（ただし既に Google カレンダーに仮登録等が入った場合は埋まり判定も併用）
  var monthKey = year + '-' + (month < 10 ? '0' + month : String(month));
  var manualMonth = cfg.MANUAL_MONTHS && cfg.MANUAL_MONTHS[monthKey];
  var manualStatus = null;
  if (manualMonth) {
    manualStatus = manualMonth[dateStr] || 'busy';
    if (manualStatus === 'busy') {
      return {
        date: dateStr,
        day: day,
        dow: dow,
        weekdayLabel: weekdayLabel,
        status: 'busy',
        isHoliday: isHoliday
      };
    }
  }

  var dayStartMs = dateObj.getTime();
  var dayEndMs = new Date(year, month - 1, day + 1, 0, 0, 0, 0).getTime();

  var morningStartMs = new Date(year, month - 1, day, cfg.MORNING_START_HOUR, 0, 0, 0).getTime();
  var morningEndMs = new Date(year, month - 1, day, cfg.MORNING_END_HOUR, 0, 0, 0).getTime();
  var afternoonStartMs = new Date(year, month - 1, day, cfg.AFTERNOON_START_HOUR, 0, 0, 0).getTime();
  var afternoonEndMs = new Date(year, month - 1, day, cfg.AFTERNOON_END_HOUR, 0, 0, 0).getTime();
  var bufferMs = (cfg.BUFFER_MINUTES || 0) * 60 * 1000;

  var morningOk = manualStatus ? (manualStatus === 'full' || manualStatus === 'morning') : true;
  var afternoonOk = manualStatus ? (manualStatus === 'full' || manualStatus === 'afternoon') : true;

  for (var i = 0; i < events.length; i++) {
    var ev = events[i];

    if (ev.isAllDay) {
      // 終日予定がその日に重なれば終日不可
      if (ev.startMs < dayEndMs && ev.endMs > dayStartMs) {
        morningOk = false;
        afternoonOk = false;
        break;
      }
      continue;
    }

    var evStart = ev.startMs - bufferMs;
    var evEnd = ev.endMs + bufferMs;

    if (evStart < morningEndMs && evEnd > morningStartMs) {
      morningOk = false;
    }
    if (evStart < afternoonEndMs && evEnd > afternoonStartMs) {
      afternoonOk = false;
    }
    if (!morningOk && !afternoonOk) {
      break;
    }
  }

  var status;
  if (morningOk && afternoonOk) {
    status = 'full';
  } else if (morningOk) {
    status = 'morning';
  } else if (afternoonOk) {
    status = 'afternoon';
  } else {
    status = 'busy';
  }

  return {
    date: dateStr,
    day: day,
    dow: dow,
    weekdayLabel: weekdayLabel,
    status: status,
    isHoliday: isHoliday
  };
}

/**
 * 選択した時間帯スロットがその日の空き状態に対して許可されるか判定
 */
function isSlotAllowed_(dayStatus, slot) {
  if (dayStatus === 'full') {
    return slot === 'full' || slot === 'morning' || slot === 'afternoon';
  }
  if (dayStatus === 'morning') {
    return slot === 'morning';
  }
  if (dayStatus === 'afternoon') {
    return slot === 'afternoon';
  }
  return false;
}

/**
 * 送信ペイロードのバリデーション
 */
function validateSubmissionPayload_(payload, cfg) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('送信データが不正です。');
  }
  if (!payload.company || !String(payload.company).trim()) {
    throw new Error('会社名をご入力ください。');
  }
  if (!payload.name || !String(payload.name).trim()) {
    throw new Error('お名前をご入力ください。');
  }
  if (!Array.isArray(payload.selections) || payload.selections.length === 0) {
    throw new Error('ご希望の日程を1つ以上お選びください。');
  }
  if (payload.selections.length > cfg.MAX_SELECTIONS) {
    throw new Error('ご希望日程は最大' + cfg.MAX_SELECTIONS + '件まで選択できます。');
  }

  var seen = {};
  for (var i = 0; i < payload.selections.length; i++) {
    var sel = payload.selections[i];
    if (!sel || !/^\d{4}-\d{2}-\d{2}$/.test(sel.date)) {
      throw new Error('日付の形式が不正です。');
    }
    if (['full', 'morning', 'afternoon'].indexOf(sel.slot) === -1) {
      throw new Error('時間帯の指定が不正です。');
    }
    if (seen[sel.date]) {
      throw new Error('同じ日付が重複して選択されています。');
    }
    seen[sel.date] = true;
  }
}

/**
 * GAS の CalendarEvent 配列を正規化する
 */
function normalizeGasEvents_(rawEvents, cfg) {
  var list = [];
  var ignoreKeywords = cfg.IGNORE_KEYWORDS || [];

  for (var i = 0; i < rawEvents.length; i++) {
    var ev = rawEvents[i];

    // 自分が辞退した予定は無視
    if (typeof ev.getMyStatus === 'function') {
      var myStatus = ev.getMyStatus();
      if (typeof CalendarApp !== 'undefined' && myStatus === CalendarApp.GuestStatus.NO) {
        continue;
      }
    }

    // 除外キーワードに一致する予定は無視
    var title = typeof ev.getTitle === 'function' ? (ev.getTitle() || '') : '';
    var shouldIgnore = false;
    for (var k = 0; k < ignoreKeywords.length; k++) {
      if (ignoreKeywords[k] && title.indexOf(ignoreKeywords[k]) !== -1) {
        shouldIgnore = true;
        break;
      }
    }
    if (shouldIgnore) {
      continue;
    }

    var isAllDay = ev.isAllDayEvent();
    var startDate = isAllDay ? ev.getAllDayStartDate() : ev.getStartTime();
    var endDate = isAllDay ? ev.getAllDayEndDate() : ev.getEndTime();

    list.push({
      startMs: startDate.getTime(),
      endMs: endDate.getTime(),
      isAllDay: isAllDay
    });
  }
  return list;
}

/**
 * 日本の祝日セットを取得（取得できない場合は空オブジェクトを返す）
 */
function getJapanHolidaySet_(rangeStart, rangeEnd, cfg) {
  var set = {};
  if (!cfg.EXCLUDE_JAPAN_HOLIDAYS || !cfg.JAPAN_HOLIDAY_CALENDAR_ID) {
    return set;
  }
  try {
    var holidayCal = CalendarApp.getCalendarById(cfg.JAPAN_HOLIDAY_CALENDAR_ID);
    if (!holidayCal) {
      return set;
    }
    var events = holidayCal.getEvents(rangeStart, rangeEnd);
    for (var i = 0; i < events.length; i++) {
      var d = events[i].isAllDayEvent() ? events[i].getAllDayStartDate() : events[i].getStartTime();
      set[formatDateKey_(d.getFullYear(), d.getMonth() + 1, d.getDate())] = true;
    }
  } catch (err) {
    // 祝日カレンダーへアクセスできない環境でも本体の動作を止めない
  }
  return set;
}

/**
 * 仮登録先のカレンダーを取得する
 * TARGET_CALENDAR_NAME（例: 'EPIC'）に一致する所有カレンダーがあればそれを優先し、無ければ CALENDAR_ID を使う
 */
function getTargetCalendar_() {
  if (CONFIG.TARGET_CALENDAR_NAME) {
    var exact = CalendarApp.getCalendarsByName(CONFIG.TARGET_CALENDAR_NAME);
    if (exact && exact.length > 0) {
      return exact[0];
    }
    var allOwned = CalendarApp.getAllOwnedCalendars();
    var targetUpper = String(CONFIG.TARGET_CALENDAR_NAME).toUpperCase();
    for (var i = 0; i < allOwned.length; i++) {
      if (String(allOwned[i].getName() || '').toUpperCase().indexOf(targetUpper) !== -1) {
        return allOwned[i];
      }
    }
  }
  var cal =
    CONFIG.CALENDAR_ID === 'primary'
      ? CalendarApp.getDefaultCalendar()
      : CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
  if (!cal) {
    throw new Error('対象の Google カレンダーが見つかりません。CALENDAR_ID を確認してください。');
  }
  return cal;
}

/**
 * 空き判定用に、メインカレンダーと仮登録先カレンダー（EPIC 等）の両方から予定を集める
 */
function getEventsAcrossCalendars_(rangeStart, rangeEnd) {
  var cals = [];
  var seenIds = {};

  var primaryCal =
    CONFIG.CALENDAR_ID === 'primary'
      ? CalendarApp.getDefaultCalendar()
      : CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
  if (primaryCal && !seenIds[primaryCal.getId()]) {
    cals.push(primaryCal);
    seenIds[primaryCal.getId()] = true;
  }

  var targetCal = getTargetCalendar_();
  if (targetCal && !seenIds[targetCal.getId()]) {
    cals.push(targetCal);
    seenIds[targetCal.getId()] = true;
  }

  var events = [];
  for (var i = 0; i < cals.length; i++) {
    events = events.concat(cals[i].getEvents(rangeStart, rangeEnd));
  }
  return events;
}

function formatDateKey_(year, month, day) {
  var m = month < 10 ? '0' + month : String(month);
  var d = day < 10 ? '0' + day : String(day);
  return year + '-' + m + '-' + d;
}

function parseDateString_(dateStr) {
  var parts = dateStr.split('-');
  return {
    year: parseInt(parts[0], 10),
    month: parseInt(parts[1], 10),
    day: parseInt(parts[2], 10)
  };
}

function formatDisplayDate_(dateStr, weekdayLabel) {
  var p = parseDateString_(dateStr);
  return p.year + '年' + p.month + '月' + p.day + '日（' + weekdayLabel + '）';
}

function slotToLabel_(slot, cfg) {
  if (slot === 'morning') {
    return '午前希望 ' + cfg.MORNING_START_HOUR + ':00〜' + cfg.MORNING_END_HOUR + ':00';
  }
  if (slot === 'afternoon') {
    return '午後希望 ' + cfg.AFTERNOON_START_HOUR + ':00〜' + cfg.AFTERNOON_END_HOUR + ':00';
  }
  return '終日OK ' + cfg.MORNING_START_HOUR + ':00〜' + cfg.AFTERNOON_END_HOUR + ':00';
}

/**
 * 希望時間帯メモ（例: "14:00〜16:00", "14時半-16時", "15時以降", "午後2時〜4時"）から
 * 開始・終了の { startHour, startMin, endHour, endMin } を抽出する純粋関数。
 * 解釈できない場合は null を返す（呼び出し元で枠のデフォルト時刻へフォールバック）。
 */
function parseTimeRangeFromNote_(timeNote, slot, cfg) {
  if (!timeNote) return null;

  // 全角英数・コロンを半角へ正規化
  var normalized = String(timeNote)
    .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
    .replace(/：/g, ':')
    .replace(/[〜～\-ー−–—]/g, '~')
    .replace(/から/g, '~')
    .replace(/\s+/g, '');

  // 時刻トークンを抽出（例: 午後2時30分, 14:30, 14時半, 14時）
  var tokenRegex = /(午前|午後)?(\d{1,2})(?::(\d{1,2})|時(?:(\d{1,2})分?|(半))?)/g;
  var matches = [];
  var m;
  while ((m = tokenRegex.exec(normalized)) !== null) {
    var meridiem = m[1] || '';
    var hour = parseInt(m[2], 10);
    var min = 0;
    if (m[3] !== undefined) {
      min = parseInt(m[3], 10);
    } else if (m[4] !== undefined) {
      min = parseInt(m[4], 10);
    } else if (m[5] === '半') {
      min = 30;
    }

    if (meridiem === '午後' && hour >= 1 && hour <= 11) {
      hour += 12;
    } else if (meridiem === '午前' && hour === 12) {
      hour = 0;
    } else if (!meridiem && slot === 'afternoon' && hour >= 1 && hour <= 6) {
      // 午後枠で「2時〜4時」のように書かれた場合は 14:00〜16:00 とみなす
      hour += 12;
    }

    if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
      matches.push({ hour: hour, min: min, index: m.index });
    }
  }

  if (matches.length === 0) return null;

  var start = matches[0];
  var end;
  if (matches.length >= 2) {
    end = matches[1];
    // 例: "午後2時〜4時" の2つ目に午前/午後が無い場合は午後に補正
    if (end.hour * 60 + end.min <= start.hour * 60 + start.min && end.hour >= 1 && end.hour <= 11) {
      end = { hour: end.hour + 12, min: end.min };
    }
    if (end.hour * 60 + end.min <= start.hour * 60 + start.min) {
      return null;
    }
  } else {
    // 開始時刻のみ指定（例: "14時以降", "14:00〜"）→ デフォルト2時間（最大 AFTERNOON_END_HOUR または 23:00）
    var defaultDurationMin = 120;
    var startTotal = start.hour * 60 + start.min;
    var maxEndHour = slot === 'morning' ? cfg.MORNING_END_HOUR : cfg.AFTERNOON_END_HOUR;
    var capTotal = Math.max(maxEndHour * 60, startTotal + 60);
    var endTotal = Math.min(startTotal + defaultDurationMin, capTotal, 23 * 60);
    if (endTotal <= startTotal) {
      endTotal = Math.min(startTotal + 60, 23 * 60 + 59);
    }
    end = { hour: Math.floor(endTotal / 60), min: endTotal % 60 };
  }

  return {
    startHour: start.hour,
    startMin: start.min,
    endHour: end.hour,
    endMin: end.min
  };
}

function buildSlotDateRange_(parts, slot, cfg, timeNote) {
  var parsed = parseTimeRangeFromNote_(timeNote, slot, cfg);
  if (parsed) {
    return {
      start: new Date(parts.year, parts.month - 1, parts.day, parsed.startHour, parsed.startMin, 0, 0),
      end: new Date(parts.year, parts.month - 1, parts.day, parsed.endHour, parsed.endMin, 0, 0)
    };
  }
  var startHour = slot === 'afternoon' ? cfg.AFTERNOON_START_HOUR : cfg.MORNING_START_HOUR;
  var endHour = slot === 'morning' ? cfg.MORNING_END_HOUR : cfg.AFTERNOON_END_HOUR;
  return {
    start: new Date(parts.year, parts.month - 1, parts.day, startHour, 0, 0, 0),
    end: new Date(parts.year, parts.month - 1, parts.day, endHour, 0, 0, 0)
  };
}

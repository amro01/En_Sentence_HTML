import test from 'node:test';
import assert from 'node:assert/strict';

import {
    WEAK_DEFAULTS,
    buildPack,
    createPool,
    fastTimeLimitFor,
    importPack,
    ingestObservation,
    isEntryDue,
    isWeakByRules,
    pickReviewBatch,
    sanitizeSignals,
    sentenceId
} from '../js/weak/weak-core.js';
import {
    isFreshEntry,
    isRecentlyServed,
    pickRecommendedRanked,
    rankReviewEntries,
    recommendationBreakdown
} from '../js/weak/weak-recommender.js';

const EN = 'I have already finished my homework.';
const ID = sentenceId(EN);
const TODAY = '2026-10-30';
const CFG = WEAK_DEFAULTS;

function sig(over) {
    return Object.assign({
        time: 0,
        thinkValid: true,
        listen: 0,
        replay: 0,
        mastery: 0,
        count: 1,
        isTrap: false,
        trapCaught: false,
        trapAutoRevealed: false,
        wrongReadCount: 0
    }, over || {});
}

function obs(over) {
    return Object.assign({
        id: ID,
        en: EN,
        zh: '我已经完成作业了。',
        sig: sig({ time: 20, replay: 2, mastery: 1 }),
        attempted: true,
        practiceId: 'P',
        attemptId: 'P|2026-10-26',
        attemptDate: '2026-10-26',
        updatedAt: '2026-10-26T10:00:00.000Z'
    }, over || {});
}

function fastObs(day, over) {
    return obs(Object.assign({
        sig: sig({ time: 7, listen: 3, mastery: 3, replay: 0 }),
        attemptId: 'P|' + day,
        attemptDate: day,
        updatedAt: day + 'T10:00:00.000Z'
    }, over || {}));
}

test('fastTimeLimitFor：<=6 词 8 秒，>6 词 12 秒', () => {
    assert.equal(fastTimeLimitFor('one two three four five six', CFG), 8);
    assert.equal(fastTimeLimitFor('one two three four five six seven', CFG), 12);
});

test('isWeakByRules：时间/额外重听/辨析错误/陷阱未抓获均可判弱', () => {
    assert.equal(isWeakByRules(sig({ time: 16 }), CFG, 0), true);
    assert.equal(isWeakByRules(sig({ time: 10 }), CFG, 4), true);
    assert.equal(isWeakByRules(sig({ time: 10, wrongReadCount: 2 }), CFG, 0), true);
    assert.equal(isWeakByRules(sig({ time: 10, isTrap: true, trapCaught: false }), CFG, 0), true);
    assert.equal(isWeakByRules(sig({ time: 10 }), CFG, 0), false);
});

test('sanitizeSignals：旧数据推断 listen/thinkValid，不丢旧分数输入', () => {
    const old = sanitizeSignals({ time: 20, replay: 2, mastery: 1, count: 1 });
    assert.equal(old.listen, 2);
    assert.equal(old.thinkValid, true);
    assert.equal(old.replay, 2, '旧 replay 仍可在 computeWeakScore 中保持旧口径');
    assert.equal(old.mastery, 1);
    const zero = sanitizeSignals({ time: 0, replay: 0, mastery: 0, count: 1 });
    assert.equal(zero.thinkValid, false);
});

test('attemptId：跨日推进连续达标，同日多次 fast 不重复累计', () => {
    const pool = createPool('宝贝');
    ingestObservation(pool, obs(), CFG, '2026-10-26');
    const entry = pool.entries[ID];
    assert.equal(entry.failCount, 1);

    ingestObservation(pool, fastObs('2026-10-27'), CFG, '2026-10-27');
    assert.equal(entry.successStreak, 1);
    assert.equal(entry.lastPassDate, '2026-10-27');

    // 同一 attemptId 的后续快照不重复推进
    ingestObservation(pool, fastObs('2026-10-27', {
        updatedAt: '2026-10-27T11:00:00.000Z'
    }), CFG, '2026-10-27');
    assert.equal(entry.successStreak, 1);

    // 同一天不同 attemptId 的第二次 fast 也不重复累计
    ingestObservation(pool, fastObs('2026-10-28'), CFG, '2026-10-27');
    assert.equal(entry.successStreak, 1);

    // 跨日 fast 才累计并毕业
    ingestObservation(pool, fastObs('2026-10-29'), CFG, '2026-10-28');
    assert.equal(entry.successStreak, 2);
    assert.equal(entry.status, 'graduated');
});

test('0 秒/无有效思考或同伴完整句暴露不构成 fastPass', () => {
    const pool = createPool('宝贝');
    ingestObservation(pool, obs(), CFG, '2026-10-26');
    const entry = pool.entries[ID];

    ingestObservation(pool, fastObs('2026-10-27'), CFG, '2026-10-27');
    assert.equal(entry.successStreak, 1);

    ingestObservation(pool, fastObs('2026-10-28', {
        sig: sig({ time: 0, thinkValid: false, listen: 3, mastery: 3, replay: 0 })
    }), CFG, '2026-10-28');
    assert.equal(entry.successStreak, 0, '0 秒/无有效思考不能 fast');

    ingestObservation(pool, fastObs('2026-10-29'), CFG, '2026-10-29');
    assert.equal(entry.successStreak, 1);

    ingestObservation(pool, fastObs('2026-10-30', {
        sig: sig({
            time: 7, thinkValid: true, listen: 3, mastery: 3, replay: 0,
            peerExposedFullSentence: true
        })
    }), CFG, '2026-10-30');
    assert.equal(entry.successStreak, 0, '阶段 1 已展示完整句的普通抢答卡不能作为盲想 fast 依据');
});

test('毕业到期：due graduated 进入抽样与推荐，未来毕业不进入', () => {
    const pool = createPool('宝贝');
    ingestObservation(pool, obs(), CFG, '2026-10-26');
    const entry = pool.entries[ID];
    ingestObservation(pool, fastObs('2026-10-27'), CFG, '2026-10-27');
    ingestObservation(pool, fastObs('2026-10-28'), CFG, '2026-10-28');
    assert.equal(entry.status, 'graduated');

    entry.nextReviewAt = '2026-10-01';
    assert.equal(isEntryDue(entry, TODAY), true);
    const picked = pickReviewBatch(pool, { limit: 5, today: TODAY });
    assert.ok(picked.some(item => item.id === ID), 'due graduated 应进入到期抽样');
    const ranked = rankReviewEntries(pool, { today: TODAY });
    assert.ok(ranked.some(item => item.entry.id === ID), 'due graduated 应进入推荐复查');

    entry.nextReviewAt = '2026-12-01';
    assert.equal(isEntryDue(entry, TODAY), false);
    assert.ok(!pickReviewBatch(pool, { limit: 5, today: TODAY }).some(item => item.id === ID));
});

test('importPack：同一 practiceId、不同 attemptId 的跨日包推进毕业', () => {
    const pool = createPool('宝贝');
    const base = {
        id: ID, en: EN, zh: '我已经完成作业了。',
        isTrap: false, trapEn: '', manualWeak: false, manualAt: null,
        attempted: true, practiceId: 'P'
    };
    const pack1 = buildPack([Object.assign({}, base, {
        sig: sig({ time: 20, replay: 2, mastery: 1 }),
        score: 46, weak: true,
        attemptId: 'P|2026-10-26', attemptDate: '2026-10-26',
        updatedAt: '2026-10-26T10:00:00.000Z'
    })], { practiceId: 'P', exportedAt: '2026-10-26T10:05:00.000Z' });
    const pack2 = buildPack([Object.assign({}, base, {
        sig: sig({ time: 7, listen: 3, mastery: 3, replay: 0 }),
        score: 0, weak: false,
        attemptId: 'P|2026-10-27', attemptDate: '2026-10-27',
        updatedAt: '2026-10-27T10:00:00.000Z'
    })], { practiceId: 'P', exportedAt: '2026-10-27T10:05:00.000Z' });
    const pack3 = buildPack([Object.assign({}, base, {
        sig: sig({ time: 7, listen: 3, mastery: 3, replay: 0 }),
        score: 0, weak: false,
        attemptId: 'P|2026-10-28', attemptDate: '2026-10-28',
        updatedAt: '2026-10-28T10:00:00.000Z'
    })], { practiceId: 'P', exportedAt: '2026-10-28T10:05:00.000Z' });

    importPack(pool, pack1, CFG, '2026-10-26');
    importPack(pool, pack2, CFG, '2026-10-27');
    assert.equal(pool.entries[ID].successStreak, 1);
    importPack(pool, pack3, CFG, '2026-10-28');
    assert.equal(pool.entries[ID].successStreak, 2);
    assert.equal(pool.entries[ID].status, 'graduated');
});

function recEntry(id, over) {
    return Object.assign({
        id: id,
        en: 'Sentence ' + id + '.',
        zh: '',
        status: 'weak',
        manualWeak: false,
        manualAt: null,
        failCount: 0,
        flagCount: 0,
        successStreak: 0,
        servedCount: 0,
        reviewCount: 0,
        ewmaScore: 0,
        lastScore: 0,
        lastSignals: null,
        lastWeakAt: null,
        lastPassAt: null,
        nextReviewAt: TODAY,
        createdAt: '2026-11-01T00:00:00.000Z',
        lastServedAt: null,
        updatedAt: '2026-11-01T00:00:00.000Z'
    }, over || {});
}

function recPool(entries) {
    const pool = createPool('宝贝');
    for (const entry of entries) pool.entries[entry.id] = entry;
    return pool;
}

test('推荐混排：新句至少 40% 名额、手动最多 2 席、2 天冷却', () => {
    const pool = recPool([
        recEntry('m1', { manualWeak: true, failCount: 3, ewmaScore: 80, servedCount: 4, createdAt: '2026-01-01T00:00:00.000Z' }),
        recEntry('m2', { manualWeak: true, failCount: 3, ewmaScore: 70, servedCount: 4, createdAt: '2026-01-01T00:00:00.000Z' }),
        recEntry('m3', { manualWeak: true, failCount: 3, ewmaScore: 60, servedCount: 4, createdAt: '2026-01-01T00:00:00.000Z' }),
        recEntry('n1', { failCount: 1, ewmaScore: 50, servedCount: 0 }),
        recEntry('n2', { failCount: 1, ewmaScore: 40, servedCount: 0 }),
        recEntry('n3', { failCount: 1, ewmaScore: 30, servedCount: 0 }),
        recEntry('recent', { failCount: 5, ewmaScore: 90, servedCount: 5, lastServedAt: TODAY })
    ]);

    assert.equal(isFreshEntry(pool.entries.n1, TODAY), true);
    assert.equal(isRecentlyServed(pool.entries.recent, TODAY), true);

    const picked = pickRecommendedRanked(pool, 5, { today: TODAY });
    const ids = picked.map(item => item.entry.id);
    assert.ok(picked.filter(item => isFreshEntry(item.entry, TODAY)).length >= 2, '至少 40% 新句');
    assert.ok(picked.filter(item => item.entry.manualWeak).length <= 2, '手动最多 2 席');
    assert.ok(!ids.includes('recent'), '2 天内已发出的句子进入冷却');

    const low = recommendationBreakdown(recEntry('low', { servedCount: 5, ewmaScore: 40 }), TODAY);
    const high = recommendationBreakdown(recEntry('high', { servedCount: 1, ewmaScore: 40 }), TODAY);
    assert.ok(low.parts.served < high.parts.served, 'servedCount 越高疲劳降权越大');
    assert.equal(low.parts.served, -15);
});

test('到期抽样：手动红标单批最多 2 席', () => {
    const pool = recPool([
        recEntry('m1', { manualWeak: true }),
        recEntry('m2', { manualWeak: true }),
        recEntry('m3', { manualWeak: true }),
        recEntry('w1', { manualWeak: false, failCount: 1 })
    ]);
    const picked = pickReviewBatch(pool, { limit: 4, today: TODAY });
    assert.equal(picked.filter(entry => entry.manualWeak).length, 2);
    assert.equal(picked.length, 3, '手动被截断后只返回可用的非手动补位');
});

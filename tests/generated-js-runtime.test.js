import test from 'node:test';
import assert from 'node:assert/strict';

import { buildGeneratedJS } from '../js/templates/generated-js.js';

const EN = 'I have already finished my homework.';

function classList(initial) {
    const set = new Set(initial || []);
    return {
        add(name) { set.add(name); },
        remove(name) { set.delete(name); },
        contains(name) { return set.has(name); },
        toggle(name, force) {
            if (force === undefined) {
                if (set.has(name)) set.delete(name);
                else set.add(name);
            } else if (force) set.add(name);
            else set.delete(name);
        },
        _set: set
    };
}

function element(extra) {
    return Object.assign({
        id: '',
        className: '',
        textContent: '',
        innerHTML: '',
        value: '',
        disabled: false,
        hidden: false,
        dataset: {},
        classList: classList(),
        childNodes: [],
        children: [],
        options: [],
        appendChild(child) { this.children.push(child); return child; },
        removeChild(child) { this.children = this.children.filter(item => item !== child); },
        insertBefore(child) { this.children.push(child); return child; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        addEventListener() {},
        setAttribute(name, value) { this[name] = value; },
        getAttribute(name) { return this[name] == null ? null : this[name]; },
        removeAttribute(name) { delete this[name]; },
        closest() { return null; },
        remove() {},
        scrollIntoView() {},
        focus() {},
        select() {},
        getContext() { return { clearRect() {}, save() {}, translate() {}, rotate() {}, fillRect() {}, restore() {} }; },
        click() {}
    }, extra || {});
}

function makeEnvironment(options) {
    const opts = options || {};
    const storage = new Map();
    if (opts.savedState) storage.set('TEST', JSON.stringify(opts.savedState));
    const localStorage = {
        getItem(key) { return storage.has(key) ? storage.get(key) : null; },
        setItem(key, value) { storage.set(key, String(value)); },
        removeItem(key) { storage.delete(key); }
    };

    const englishDiv = element({ id: 'english-0', textContent: EN, childNodes: [] });
    const hint = element({ hidden: true });
    const slot = element();
    const btn = element({ disabled: true });
    const chips = [
        element({ dataset: { variantIndex: '0' } }),
        element({ dataset: { variantIndex: '1' } })
    ];
    const energyBar = element();
    const card = element({
        dataset: {
            english: encodeURIComponent(EN),
            zh: encodeURIComponent('我已经完成作业了。'),
            cardIndex: '0',
            startVariants: JSON.stringify([
                { starter: 'I have', full_sentence: EN, tag: 'A' },
                { starter: 'I have already', full_sentence: 'I have already done my homework.', tag: 'B' }
            ])
        },
        classList: classList(['card']),
        querySelector(selector) {
            if (selector === '.english') return englishDiv;
            if (selector === '.variant-hint') return hint;
            if (selector === '.start-slot') return slot;
            if (selector === '.start-slot-btn' || selector === '.reveal-btn') return btn;
            if (selector === '.energy-bar') return energyBar;
            return null;
        },
        querySelectorAll(selector) {
            if (selector === '.starter-chip') return chips;
            return [];
        },
        closest(selector) { return selector === '.card' ? card : null; },
        hasAttribute() { return false; }
    });
    btn.closest = () => card;
    chips.forEach(chip => { chip.closest = () => card; });

    const document = {
        readyState: 'loading',
        body: element(),
        getElementById(id) {
            if (id === 'english-0') return englishDiv;
            if (id === 'star-display' || id === 'star-rating' || id === 'medal-message') return element();
            if (id === 'maleVoiceSelect' || id === 'femaleVoiceSelect' || id === 'speedSelectGenerated') return element();
            return null;
        },
        querySelectorAll(selector) {
            if (selector === '.card[data-english]') return [card];
            if (selector === '.english') return [englishDiv];
            return [];
        },
        querySelector() { return null; },
        createElement(tag) { return element({ tagName: String(tag).toUpperCase() }); },
        addEventListener() {}
    };

    const source = buildGeneratedJS({
        childName: '宝贝',
        practiceId: 'TEST',
        replayLimit: 3,
        timeLimit: 15,
        masteryThreshold: 3,
        parentLockEnabled: true,
        parentPasscode: '',
        generatorUrl: '',
        weakThreshold: 40,
        fastThreshold: 22,
        totalSentences: 0
    });
    const factory = new Function(
        'window', 'document', 'localStorage', 'alert', 'Node',
        'btoa', 'atob', 'unescape', 'escape',
        source + '\nreturn { appState, getStats, createEmptyStatItem, startCardThinking, handleRevealBtn, commitPlaybackStats, calculateStars, refreshVariantHint, CONFIG };'
    );
    const window = { open() { return null; } };
    const api = factory(
        window, document, localStorage, function() {}, { TEXT_NODE: 3, ELEMENT_NODE: 1 },
        btoa, atob, unescape, escape
    );
    return { api, storage, card, englishDiv, btn, chips, hint, appState: api.appState, localStorage };
}

test('运行时门禁：未选起手式或不足 1000ms 不记录成绩', () => {
    const env = makeEnvironment();
    env.card.dataset.activeAt = String(Date.now() - 3000);
    env.api.handleRevealBtn(env.btn, 'english-0');
    assert.equal(env.api.getStats()[EN], undefined, '未选起手式不得展开/记分');

    env.card.dataset.starterChosen = 'true';
    env.card.dataset.activeAt = String(Date.now());
    env.api.handleRevealBtn(env.btn, 'english-0');
    assert.equal(env.api.getStats()[EN], undefined, '不足 1000ms 不得展开/记分');

    env.card.dataset.activeAt = String(Date.now() - 1500);
    env.api.handleRevealBtn(env.btn, 'english-0');
    const st = env.api.getStats()[EN];
    assert.ok(st);
    assert.equal(st.count, 1);
    assert.equal(st.thinkValid, true);
    assert.equal(st.time, 1);
});

test('运行时计数：首次收听、阈值内打磨、超阈值重听分离', () => {
    const env = makeEnvironment();
    const playback = {
        card: env.card,
        englishText: EN,
        stats: env.api.getStats(),
        energyBar: null,
        variantPreview: false
    };
    env.api.commitPlaybackStats(playback);
    env.api.commitPlaybackStats(playback);
    env.api.commitPlaybackStats(playback);
    let st = env.api.getStats()[EN];
    assert.equal(st.listen, 3);
    assert.equal(st.mastery_count, 3);
    assert.equal(st.replay, 0, '3 次正常打磨不计重听');

    env.api.commitPlaybackStats(playback);
    st = env.api.getStats()[EN];
    assert.equal(st.listen, 4);
    assert.equal(st.mastery_count, 3);
    assert.equal(st.replay, 1, '第 4 次才计额外重听');
});

test('运行时计数：切换变体试听不增加主句 replay/mastery', () => {
    const env = makeEnvironment();
    const main = {
        card: env.card,
        englishText: EN,
        stats: env.api.getStats(),
        energyBar: null,
        variantPreview: false
    };
    env.api.commitPlaybackStats(main);
    env.api.commitPlaybackStats(main);
    env.api.commitPlaybackStats(main);
    const before = JSON.parse(JSON.stringify(env.api.getStats()[EN]));

    env.api.commitPlaybackStats({
        card: env.card,
        englishText: EN,
        stats: env.api.getStats(),
        energyBar: null,
        variantPreview: true
    });
    const after = env.api.getStats()[EN];
    assert.equal(after.listen, before.listen);
    assert.equal(after.replay, before.replay);
    assert.equal(after.mastery_count, before.mastery_count);
    assert.equal(after.variantListens, 1);

    env.card.dataset.firstRevealed = 'true';
    env.card.dataset.starterChosen = 'true';
    const beforeChip = JSON.parse(JSON.stringify(env.api.getStats()[EN]));
    env.api.startCardThinking(env.chips[1]);
    const afterChip = env.api.getStats()[EN];
    assert.equal(afterChip.listen, beforeChip.listen);
    assert.equal(afterChip.replay, beforeChip.replay);
    assert.equal(afterChip.mastery_count, beforeChip.mastery_count);
    assert.equal(afterChip.time, beforeChip.time);
    assert.equal(env.api.appState.variantSeen['0'].length, 1);
});

test('运行时跨日：检测到 attemptDate 变化后清空当轮状态', () => {
    const env = makeEnvironment({
        savedState: {
            stats: { [EN]: { time: 20, listen: 2, replay: 0, mastery_count: 2, count: 1 } },
            peerResolved: { 0: true },
            variantSeen: { 0: [0] },
            stage1: { 0: { resolved: true, wrongClicks: 1, ms: 3000 } },
            attemptDate: '2000-01-01'
        }
    });
    assert.deepEqual(env.api.appState.stats, {});
    assert.deepEqual(env.api.appState.peerResolved, {});
    assert.deepEqual(env.api.appState.variantSeen, {});
    assert.deepEqual(env.api.appState.stage1, {});
    assert.match(env.api.appState.attemptDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(env.api.appState.attemptId.startsWith('TEST|'));
});

test('运行时评星：0 秒/无有效思考不再豁免速刷与 6 月亮', () => {
    const env = makeEnvironment();
    env.api.getStats().A = { time: 0, thinkValid: false, listen: 0, replay: 0, mastery_count: 0, count: 1 };
    const result = env.api.calculateStars();
    assert.equal(result.hasSpeedrunFlag, true);
    assert.notEqual(result.stars, 6);

    env.api.getStats().A = { time: 5, thinkValid: true, listen: 3, replay: 0, mastery_count: 3, count: 1 };
    const six = env.api.calculateStars();
    assert.equal(six.stars, 6);
});

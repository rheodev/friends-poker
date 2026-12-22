import { Graphics, Node, tween } from 'cc';
import { loadGame, loadProfile, roomInUrl, saveGame, type RoomConfig } from '../net/session';
import type { GameType } from '../shared/protocol';
import { getViewport } from '../widgets/layout';
import { AVATARS, avatar, card, drawParlourBackdrop } from '../widgets/pieces';
import { button, circle, color, drawIcon, input, label, node, onTap, panel, ring, THEME } from '../widgets/ui';

export interface LobbyForm extends RoomConfig {
  nickname: string;
  avatar: number;
  code: string;
}

const NAME_PREFIXES = [
  '翡翠',
  '红桃',
  '金花',
  '清风',
  '锦鲤',
  '星辰',
  '月光',
  '满贯',
  '微风',
  '幸运',
  '竹影',
  '云端',
  '逍遥',
  '琉璃',
  '琥珀',
  '银杏',
];
const NAME_SUFFIXES = [
  '牌侠',
  '赌圣',
  '大亨',
  '雀神',
  '掌柜',
  '船长',
  '骑士',
  '狐狸',
  '墨客',
  '玩家',
  '大师',
  '财神',
  '熊猫',
  '少年',
  '行家',
  '赢家',
];

export function randomNickname(exclude = ''): string {
  for (let i = 0; i < 8; i++) {
    const a = NAME_PREFIXES[Math.floor(Math.random() * NAME_PREFIXES.length)];
    const b = NAME_SUFFIXES[Math.floor(Math.random() * NAME_SUFFIXES.length)];
    const candidate = `${a}${b}`;
    if (candidate !== exclude) return candidate;
  }
  return `${NAME_PREFIXES[0]}${NAME_SUFFIXES[0]}`;
}

/** Extracts a 6-digit room code from pasted invite links/messages or raw digits. */
function extractRoomCode(raw: string): string {
  const six = raw.match(/\d{6}/);
  if (six) return six[0];
  return raw.replace(/\D/g, '').slice(0, 6);
}

export function initialForm(): LobbyForm {
  const profile = loadProfile();
  return {
    game: loadGame(),
    nickname: profile?.nickname ?? randomNickname(),
    avatar: profile?.avatar ?? Math.floor(Math.random() * AVATARS.length),
    totalHands: 10,
    baseStake: 1,
    turnSeconds: 20,
    rule235: false,
    code: roomInUrl(),
  };
}

function drawHeroCrest(root: Node, y: number, compact: boolean, game: GameType) {
  const crest = node(root, 0, y);
  const cw = compact ? 42 : 52;
  const fanX = compact ? 48 : 58;
  const fanY = compact ? 42 : 46;

  if (game === 'holdem') {
    card(crest, -fanX * 0.55, fanY + 4, cw + 2, { suit: 0, rank: 14 }, 12);
    card(crest, fanX * 0.55, fanY + 4, cw + 2, { suit: 1, rank: 14 }, -12);
  } else {
    card(crest, -fanX, fanY, cw, { suit: 0, rank: 14 }, 16);
    card(crest, 0, fanY + 8, cw + 2, { suit: 1, rank: 14 }, 0);
    card(crest, fanX, fanY, cw, { suit: 3, rank: 14 }, -16);
  }

  const titleY = compact ? -24 : -42;
  const wingOuter = compact ? 290 : 250;
  const wingInner = game === 'holdem' ? (compact ? 140 : 155) : compact ? 115 : 125;
  const g = node(crest, 0, titleY).addComponent(Graphics);
  g.strokeColor = color(THEME.gold, 150);
  g.lineWidth = 2;
  g.moveTo(-wingOuter, 0);
  g.lineTo(-wingInner, 0);
  g.moveTo(wingInner, 0);
  g.lineTo(wingOuter, 0);
  g.stroke();
  g.fillColor = color(THEME.gold, 210);
  g.circle(-wingInner, 0, 4);
  g.circle(wingInner, 0, 4);
  g.fill();

  const title = game === 'holdem' ? '德州扑克' : '炸金花';
  const subtitle = game === 'holdem' ? '好友私房 · 无限注德州' : '好友私房 · 三张牌对决';
  const titleSize = compact ? 46 : 56;
  label(crest, title, 0, titleY - 3, titleSize, '#04120d', { bold: true });
  label(crest, title, 0, titleY, titleSize, THEME.goldBright, { bold: true });
  label(crest, subtitle, 0, titleY - (compact ? 38 : 50), compact ? 19 : 22, THEME.muted);
}

interface LobbyActions {
  redraw(): void;
  create(): void;
  join(): void;
}

function renderCreate(root: Node, form: LobbyForm, actions: LobbyActions, wide: boolean) {
  const box = panel(root, wide ? 280 : 0, wide ? 10 : -160, wide ? 520 : 650, wide ? 360 : 440, {
    fill: THEME.panel,
    alpha: 235,
    radius: wide ? 24 : 26,
    border: THEME.border,
  });
  const width = wide ? 452 : 584;
  const height = wide ? 44 : 56;
  const size = wide ? 20 : 25;
  const top = wide ? 144 : 176;
  const zjh = form.game === 'zjh';
  const hint = !zjh ? '德州扑克 · 2–6 人局' : form.rule235
    ? '杂色 235 胜豹子，输给其他牌型'
    : '豹子 > 同花顺 > 金花 > 顺子 > 对子 > 单张';
  label(box, hint, -width / 2, top, wide ? 16 : 20, THEME.muted, {
    align: 'left', maxWidth: width - (wide ? 116 : 152),
  });
  if (zjh) {
    button(box, {
      name: 'rule235', text: form.rule235 ? '235 开' : '235 关',
      x: wide ? 174 : 224, y: top, width: wide ? 104 : 136, height, radius: 13, size,
      fill: form.rule235 ? THEME.amber : THEME.panelSoft,
      border: form.rule235 ? THEME.goldBright : THEME.border,
      onClick: () => {
        form.rule235 = !form.rule235;
        actions.redraw();
      },
    });
  }

  (['zjh', 'holdem'] as const).forEach((game, i) => {
    const active = game === form.game;
    button(box, {
      name: i ? 'gameHoldem' : 'gameZjh', text: i ? '德州扑克' : '炸金花',
      x: (i ? 1 : -1) * (width + 12) / 4, y: wide ? 90 : 110,
      width: (width - 12) / 2, height, radius: 14, size,
      fill: active ? THEME.amber : THEME.panelSoft,
      border: active ? THEME.goldBright : THEME.border,
      textFill: active ? THEME.bgDeep : THEME.muted,
      onClick: () => {
        if (active) return;
        form.game = game;
        saveGame(game);
        actions.redraw();
      },
    });
  });

  const step = wide ? 120 : 152;
  function row<K extends 'totalHands' | 'baseStake' | 'turnSeconds'>(
    key: K, title: string, values: LobbyForm[K][], y: number, unit: string,
  ) {
    label(box, title, -width / 2, y, size, THEME.text, { align: 'left', maxWidth: width - 3 * step });
    values.forEach((value, i) => {
      const active = form[key] === value;
      button(box, {
        name: `${key === 'totalHands' ? 'hands' : key}${value}`, text: `${value}${unit}`,
        x: width / 2 - (2.5 - i) * step + 6, y, width: step - 12, height, radius: 13, size,
        fill: active ? THEME.secondary : THEME.panelSoft,
        border: active ? THEME.gold : THEME.border,
        textFill: active ? THEME.text : THEME.muted,
        onClick: () => {
          if (active) return;
          form[key] = value;
          actions.redraw();
        },
      });
    });
  }
  row('totalHands', '局数', [5, 10, 20], wide ? 36 : 44, ' 局');
  row('baseStake', '底分', [1, 2, 5], wide ? -16 : -20, ' 分');
  row('turnSeconds', '行动限时', [10, 20, 30], wide ? -68 : -84, ' 秒');
  button(box, {
    name: 'create', text: '创建房间', hotkey: 'Enter',
    x: 0, y: wide ? -132 : -160, width, height: wide ? 60 : 72,
    radius: 18, size: wide ? 28 : 34, fill: THEME.primary, border: THEME.gold,
    onClick: actions.create,
  });
}

export function renderLobby(root: Node, form: LobbyForm, actions: LobbyActions) {
  const vp = getViewport();
  drawParlourBackdrop(root);

  if (vp.landscape) {
    renderLandscapeLobby(root, form, actions);
    return;
  }

  // Portrait H5 layout (750 x 1334)
  drawHeroCrest(root, 530, false, form.game);

  const profileCard = panel(root, 0, 236, 650, 312, {
    fill: THEME.panel,
    alpha: 235,
    radius: 26,
    border: THEME.border,
  });

  const preview = node(profileCard, -232, 88);
  ring(preview, 0, 0, 48, THEME.gold, 3, 210);
  avatar(preview, form.avatar, 0, 0, 42);

  const name = input(profileCard, {
    name: 'nickname',
    value: form.nickname,
    placeholder: '输入你的昵称',
    x: 12,
    y: 88,
    width: 368,
    height: 76,
    maxLength: 12,
  });
  name.node.on('text-changed', () => (form.nickname = name.string));

  const diceBtn = button(profileCard, {
    name: 'randomName',
    text: '',
    icon: 'dice',
    x: 246,
    y: 88,
    width: 80,
    height: 76,
    radius: 16,
    fill: THEME.panelSoft,
    border: THEME.goldDim,
    textFill: THEME.goldBright,
    onClick: () => {
      form.nickname = randomNickname(form.nickname);
      name.string = form.nickname;
      const iconNode = diceBtn.children[0];
      if (iconNode) {
        tween(iconNode).stop();
        tween(iconNode).by(0.32, { angle: -360 }, { easing: 'backOut' }).start();
      }
    },
  });

  const div = node(profileCard, 0, 24).addComponent(Graphics);
  div.strokeColor = color(THEME.border, 110);
  div.lineWidth = 1.5;
  div.moveTo(-290, 0);
  div.lineTo(290, 0);
  div.stroke();

  AVATARS.forEach((_, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = -216 + col * 144;
    const y = -26 - row * 90;
    const selected = i === form.avatar;
    const choice = node(profileCard, x, y, 108, 82, `btn:avatar${i}`);
    if (selected) {
      ring(choice, 0, 0, 40, THEME.gold, 4, 240);
      ring(choice, 0, 0, 45, THEME.goldBright, 1.5, 90);
    }
    avatar(choice, i, 0, 0, selected ? 34 : 31);
    if (selected) {
      const tick = circle(choice, 27, -23, 13, THEME.gold, 255, THEME.panel, 2);
      drawIcon(tick, 'check', 0, 0, 14, THEME.bgDeep);
    }
    onTap(choice, () => {
      form.avatar = i;
      actions.redraw();
    });
  });

  renderCreate(root, form, actions, false);

  const joinCard = panel(root, 0, -470, 650, 148, {
    fill: THEME.panel,
    alpha: 235,
    radius: 26,
    border: THEME.border,
  });
  label(joinCard, '加入已有房间', -290, 44, 25, THEME.text, { bold: true, align: 'left', maxWidth: 260 });

  const code = input(joinCard, {
    name: 'code',
    value: form.code,
    placeholder: '输入或粘贴 6 位房号',
    x: -102,
    y: -26,
    width: 380,
    height: 78,
    maxLength: 64,
  });
  code.node.on('text-changed', () => {
    const cleaned = extractRoomCode(code.string);
    form.code = cleaned;
    if (code.string !== cleaned) code.string = cleaned;
  });

  button(joinCard, {
    name: 'join',
    text: '加入',
    x: 196,
    y: -26,
    width: 190,
    height: 78,
    radius: 18,
    size: 32,
    fill: THEME.secondary,
    border: THEME.border,
    onClick: actions.join,
  });
}

/** PC Web Landscape two-column parlour lobby (1280 x 720). */
function renderLandscapeLobby(root: Node, form: LobbyForm, actions: LobbyActions) {
  drawHeroCrest(root, 268, true, form.game);

  // Left Card: Player Profile & Avatar Grid
  const profileCard = panel(root, -280, -42, 520, 464, {
    fill: THEME.panel,
    alpha: 238,
    radius: 24,
    border: THEME.border,
  });

  label(profileCard, '玩家身份', -224, 192, 22, THEME.goldBright, { bold: true, align: 'left', maxWidth: 200 });
  label(profileCard, '昵称与头像', 224, 192, 18, THEME.muted, { align: 'right', maxWidth: 160 });

  const preview = node(profileCard, -182, 112);
  ring(preview, 0, 0, 46, THEME.gold, 3, 215);
  avatar(preview, form.avatar, 0, 0, 40);

  const name = input(profileCard, {
    name: 'nickname',
    value: form.nickname,
    placeholder: '输入你的昵称',
    x: 12,
    y: 112,
    width: 274,
    height: 68,
    fontSize: 25,
    maxLength: 12,
  });
  name.node.on('text-changed', () => (form.nickname = name.string));

  const diceBtn = button(profileCard, {
    name: 'randomName',
    text: '',
    icon: 'dice',
    x: 192,
    y: 112,
    width: 66,
    height: 68,
    radius: 15,
    fill: THEME.panelSoft,
    border: THEME.goldDim,
    textFill: THEME.goldBright,
    onClick: () => {
      form.nickname = randomNickname(form.nickname);
      name.string = form.nickname;
      const iconNode = diceBtn.children[0];
      if (iconNode) {
        tween(iconNode).stop();
        tween(iconNode).by(0.32, { angle: -360 }, { easing: 'backOut' }).start();
      }
    },
  });

  const div = node(profileCard, 0, 42).addComponent(Graphics);
  div.strokeColor = color(THEME.border, 115);
  div.lineWidth = 1.5;
  div.moveTo(-226, 0);
  div.lineTo(226, 0);
  div.stroke();

  label(profileCard, '选择头像', -224, 14, 18, THEME.muted, { align: 'left', maxWidth: 160 });

  AVATARS.forEach((_, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = -168 + col * 112;
    const y = -54 - row * 104;
    const selected = i === form.avatar;
    const choice = node(profileCard, x, y, 92, 92, `btn:avatar${i}`);
    if (selected) {
      ring(choice, 0, 0, 40, THEME.gold, 3.5, 240);
      ring(choice, 0, 0, 45, THEME.goldBright, 1.5, 90);
    }
    avatar(choice, i, 0, 0, selected ? 34 : 31);
    if (selected) {
      const tick = circle(choice, 26, -24, 12, THEME.gold, 255, THEME.panel, 2);
      drawIcon(tick, 'check', 0, 0, 13, THEME.bgDeep);
    }
    onTap(choice, () => {
      form.avatar = i;
      actions.redraw();
    });
  });

  renderCreate(root, form, actions, true);

  const joinCard = panel(root, 280, -228, 520, 92, {
    fill: THEME.panel,
    alpha: 238,
    radius: 24,
    border: THEME.border,
  });

  const code = input(joinCard, {
    name: 'code',
    value: form.code,
    placeholder: '输入或粘贴 6 位房号',
    x: -82,
    y: 0,
    width: 288,
    height: 64,
    fontSize: 24,
    maxLength: 64,
  });
  code.node.on('text-changed', () => {
    const cleaned = extractRoomCode(code.string);
    form.code = cleaned;
    if (code.string !== cleaned) code.string = cleaned;
  });

  button(joinCard, {
    name: 'join',
    text: '加入房间',
    x: 150,
    y: 0,
    width: 154,
    height: 64,
    radius: 16,
    size: 25,
    fill: THEME.secondary,
    border: THEME.border,
    onClick: actions.join,
  });
}

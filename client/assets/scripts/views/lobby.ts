import { Graphics, Node, tween, Vec3 } from 'cc';
import { loadGame, loadProfile, roomInUrl, saveGame } from '../net/session';
import type { GameType } from '../shared/protocol';
import { getViewport } from '../widgets/layout';
import { AVATARS, avatar, card, drawParlourBackdrop } from '../widgets/pieces';
import { button, circle, color, drawIcon, input, label, node, onTap, panel, ring, THEME } from '../widgets/ui';

export interface LobbyForm {
  game: GameType;
  nickname: string;
  avatar: number;
  hands: 10 | 20;
  rule235: boolean;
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
    hands: 10,
    rule235: false,
    code: roomInUrl(),
  };
}

function drawHeroCrest(root: Node, y: number, compact: boolean, game: GameType) {
  const crest = node(root, 0, y);
  const cw = compact ? 42 : 52;
  const fanX = compact ? 48 : 58;
  const fanY = compact ? 26 : 34;

  if (game === 'holdem') {
    card(crest, -fanX * 0.55, fanY + 4, cw + 2, { suit: 0, rank: 14 }, 12);
    card(crest, fanX * 0.55, fanY + 4, cw + 2, { suit: 1, rank: 14 }, -12);
  } else {
    card(crest, -fanX, fanY, cw, { suit: 0, rank: 14 }, 16);
    card(crest, 0, fanY + 8, cw + 2, { suit: 1, rank: 14 }, 0);
    card(crest, fanX, fanY, cw, { suit: 3, rank: 14 }, -16);
  }

  const titleY = compact ? -24 : -28;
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
  label(crest, subtitle, 0, compact ? -62 : -78, compact ? 19 : 22, THEME.muted);
}

export function renderLobby(
  root: Node,
  form: LobbyForm,
  actions: { redraw(): void; create(): void; join(): void },
) {
  const vp = getViewport();
  drawParlourBackdrop(root);

  if (vp.landscape) {
    renderLandscapeLobby(root, form, actions);
    return;
  }

  // Portrait H5 layout (750 x 1334)
  drawHeroCrest(root, 548, false, form.game);

  const profileCard = panel(root, 0, 268, 650, 312, {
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

  const isHoldem = form.game === 'holdem';
  const createCard = panel(root, 0, -118, 650, 396, {
    fill: THEME.panel,
    alpha: 235,
    radius: 26,
    border: THEME.border,
  });

  label(createCard, '创建好友房', -290, 158, 25, THEME.goldBright, { bold: true, align: 'left', maxWidth: 240 });
  label(createCard, '2–6 人局', 290, 158, 21, THEME.muted, { align: 'right', maxWidth: 160 });

  // Game mode toggle at top of Create Room card
  (
    [
      ['zjh', '炸金花', -150],
      ['holdem', '德州扑克', 150],
    ] as const
  ).forEach(([mode, text, gx]) => {
    const active = form.game === mode;
    button(createCard, {
      name: mode === 'zjh' ? 'gameZjh' : 'gameHoldem',
      text,
      x: gx,
      y: 94,
      width: 284,
      height: 64,
      radius: 15,
      size: 26,
      fill: active ? THEME.amber : THEME.panelSoft,
      border: active ? THEME.goldBright : THEME.border,
      textFill: active ? THEME.text : THEME.muted,
      onClick: () => {
        if (form.game === mode) return;
        form.game = mode;
        saveGame(mode);
        actions.redraw();
      },
    });
  });

  if (isHoldem) {
    ([10, 20] as const).forEach((hands, i) => {
      const active = form.hands === hands;
      button(createCard, {
        name: `hands${hands}`,
        text: `${hands} 局`,
        x: i === 0 ? -150 : 150,
        y: 6,
        width: 284,
        height: 76,
        radius: 16,
        size: 28,
        fill: active ? THEME.secondary : THEME.panelSoft,
        border: active ? THEME.gold : THEME.border,
        textFill: active ? THEME.text : THEME.muted,
        onClick: () => {
          form.hands = hands;
          actions.redraw();
        },
      });
    });
  } else {
    ([10, 20] as const).forEach((hands, i) => {
      const active = form.hands === hands;
      button(createCard, {
        name: `hands${hands}`,
        text: `${hands} 局`,
        x: -206 + i * 194,
        y: 12,
        width: 178,
        height: 72,
        radius: 16,
        size: 27,
        fill: active ? THEME.secondary : THEME.panelSoft,
        border: active ? THEME.gold : THEME.border,
        textFill: active ? THEME.text : THEME.muted,
        onClick: () => {
          form.hands = hands;
          actions.redraw();
        },
      });
    });

    button(createCard, {
      name: 'rule235',
      text: form.rule235 ? '235 开' : '235 关',
      x: 194,
      y: 12,
      width: 194,
      height: 72,
      radius: 16,
      size: 26,
      fill: form.rule235 ? THEME.amber : THEME.panelSoft,
      border: form.rule235 ? THEME.goldBright : THEME.border,
      textFill: form.rule235 ? THEME.text : THEME.muted,
      onClick: () => {
        form.rule235 = !form.rule235;
        actions.redraw();
      },
    });

    const ruleHint = form.rule235
      ? '已开启 235：不同花色 2-3-5 可赢豹子，对其他牌型为最小单张'
      : '标准规则：豹子 > 同花顺 > 金花 > 顺子 > 对子 > 单张';
    label(createCard, ruleHint, 0, -48, 20, form.rule235 ? THEME.gold : THEME.muted, { maxWidth: 590 });
  }

  const createBtn = button(createCard, {
    name: 'create',
    text: '创建房间',
    x: 0,
    y: -124,
    width: 584,
    height: 92,
    radius: 20,
    size: 35,
    fill: THEME.primary,
    border: THEME.gold,
    onClick: actions.create,
  });
  tween(createBtn)
    .repeatForever(
      tween(createBtn)
        .to(1.8, { scale: new Vec3(1.015, 1.015, 1) }, { easing: 'sineInOut' })
        .to(1.8, { scale: new Vec3(1, 1, 1) }, { easing: 'sineInOut' }),
    )
    .start();

  const joinCard = panel(root, 0, -432, 650, 174, {
    fill: THEME.panel,
    alpha: 235,
    radius: 26,
    border: THEME.border,
  });
  label(joinCard, '加入已有房间', -290, 46, 25, THEME.text, { bold: true, align: 'left', maxWidth: 260 });

  const code = input(joinCard, {
    name: 'code',
    value: form.code,
    placeholder: '输入或粘贴房号',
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
function renderLandscapeLobby(
  root: Node,
  form: LobbyForm,
  actions: { redraw(): void; create(): void; join(): void },
) {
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

  // Right Column Top: Create Room Card
  const isHoldem = form.game === 'holdem';
  const createCard = panel(root, 280, 40, 520, 300, {
    fill: THEME.panel,
    alpha: 238,
    radius: 24,
    border: THEME.border,
  });

  label(createCard, '创建好友房', -224, 118, 22, THEME.goldBright, { bold: true, align: 'left', maxWidth: 220 });
  label(createCard, '2–6 人私房对局', 224, 118, 18, THEME.muted, { align: 'right', maxWidth: 180 });

  (
    [
      ['zjh', '炸金花', -116],
      ['holdem', '德州扑克', 116],
    ] as const
  ).forEach(([mode, text, gx]) => {
    const active = form.game === mode;
    button(createCard, {
      name: mode === 'zjh' ? 'gameZjh' : 'gameHoldem',
      text,
      x: gx,
      y: 66,
      width: 220,
      height: 50,
      radius: 13,
      size: 21,
      fill: active ? THEME.amber : THEME.panelSoft,
      border: active ? THEME.goldBright : THEME.border,
      textFill: active ? THEME.text : THEME.muted,
      onClick: () => {
        if (form.game === mode) return;
        form.game = mode;
        saveGame(mode);
        actions.redraw();
      },
    });
  });

  if (isHoldem) {
    ([10, 20] as const).forEach((hands, i) => {
      const active = form.hands === hands;
      button(createCard, {
        name: `hands${hands}`,
        text: `${hands} 局`,
        x: i === 0 ? -116 : 116,
        y: -2,
        width: 220,
        height: 58,
        radius: 14,
        size: 24,
        fill: active ? THEME.secondary : THEME.panelSoft,
        border: active ? THEME.gold : THEME.border,
        textFill: active ? THEME.text : THEME.muted,
        onClick: () => {
          form.hands = hands;
          actions.redraw();
        },
      });
    });
  } else {
    ([10, 20] as const).forEach((hands, i) => {
      const active = form.hands === hands;
      button(createCard, {
        name: `hands${hands}`,
        text: `${hands} 局`,
        x: -156 + i * 150,
        y: 4,
        width: 138,
        height: 54,
        radius: 14,
        size: 23,
        fill: active ? THEME.secondary : THEME.panelSoft,
        border: active ? THEME.gold : THEME.border,
        textFill: active ? THEME.text : THEME.muted,
        onClick: () => {
          form.hands = hands;
          actions.redraw();
        },
      });
    });

    button(createCard, {
      name: 'rule235',
      text: form.rule235 ? '235 开' : '235 关',
      x: 152,
      y: 4,
      width: 148,
      height: 54,
      radius: 14,
      size: 22,
      fill: form.rule235 ? THEME.amber : THEME.panelSoft,
      border: form.rule235 ? THEME.goldBright : THEME.border,
      textFill: form.rule235 ? THEME.text : THEME.muted,
      onClick: () => {
        form.rule235 = !form.rule235;
        actions.redraw();
      },
    });

    const ruleHint = form.rule235
      ? '已开启 235：不同花色 2-3-5 专克豹子，对其余牌型最小'
      : '标准规则：豹子 > 同花顺 > 金花 > 顺子 > 对子 > 单张';
    label(createCard, ruleHint, 0, -40, 16, form.rule235 ? THEME.gold : THEME.muted, { maxWidth: 468 });
  }

  const createBtn = button(createCard, {
    name: 'create',
    text: '创建房间',
    hotkey: 'Enter',
    x: 0,
    y: -96,
    width: 452,
    height: 68,
    radius: 18,
    size: 29,
    fill: THEME.primary,
    border: THEME.gold,
    onClick: actions.create,
  });
  tween(createBtn)
    .repeatForever(
      tween(createBtn)
        .to(1.8, { scale: new Vec3(1.012, 1.012, 1) }, { easing: 'sineInOut' })
        .to(1.8, { scale: new Vec3(1, 1, 1) }, { easing: 'sineInOut' }),
    )
    .start();

  // Right Column Bottom: Join Room Card
  const joinCard = panel(root, 280, -198, 520, 152, {
    fill: THEME.panel,
    alpha: 238,
    radius: 24,
    border: THEME.border,
  });
  label(joinCard, '加入已有房间', -224, 42, 22, THEME.text, { bold: true, align: 'left', maxWidth: 220 });
  label(joinCard, '输入 6 位数字房号', 224, 42, 17, THEME.muted, { align: 'right', maxWidth: 180 });

  const code = input(joinCard, {
    name: 'code',
    value: form.code,
    placeholder: '输入或粘贴 6 位房号',
    x: -82,
    y: -22,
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
    y: -22,
    width: 154,
    height: 64,
    radius: 16,
    size: 25,
    fill: THEME.secondary,
    border: THEME.border,
    onClick: actions.join,
  });
}

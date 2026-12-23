import { Graphics, Node, tween, Vec3 } from 'cc';
import type { RankEntry } from '../shared/protocol';
import { getViewport } from '../widgets/layout';
import { avatar, drawParlourBackdrop } from '../widgets/pieces';
import { button, circle, color, drawIcon, label, node, panel, ring, setOpacity, THEME } from '../widgets/ui';

const RANK_COLORS = ['#f0c451', '#c7d2d9', '#d28b52'];

export function renderFinal(root: Node, ranking: RankEntry[], back: () => void, rematch?: () => void) {
  const vp = getViewport();
  const wide = vp.landscape;
  drawParlourBackdrop(root);

  // Header
  const header = node(root, 0, wide ? 286 : 535);
  const emblem = circle(header, 0, wide ? 36 : 52, wide ? 24 : 34, THEME.panelSoft, 255, THEME.gold, 2.5);
  drawIcon(emblem, 'crown', 0, 2, wide ? 26 : 36, THEME.gold);

  const titleY = wide ? -10 : -14;
  const g = node(header, 0, titleY).addComponent(Graphics);
  g.strokeColor = color(THEME.gold, 130);
  g.lineWidth = 2;
  g.moveTo(wide ? -290 : -250, 0);
  g.lineTo(-140, 0);
  g.moveTo(140, 0);
  g.lineTo(wide ? 290 : 250, 0);
  g.stroke();

  label(header, '牌局总结算', 0, titleY, wide ? 38 : 46, THEME.goldBright, { bold: true });
  label(header, `共 ${ranking.length} 位玩家完赛`, 0, wide ? -44 : -58, wide ? 19 : 22, THEME.muted);

  // Ranking rows with staggered entrance
  const rowW = wide ? 780 : 646;
  const startY = wide ? 168 : 340;
  // Substituted players are listed too, so there can be more rows than the six that fit.
  const scale = Math.min(1, 5 / (ranking.length - 1));
  const step = (wide ? 74 : 128) * scale;

  ranking.forEach((entry, i) => {
    const isChamp = i === 0;
    const rowY = startY - i * step - (wide && i > 0 ? 8 : 0);
    const rowH = wide ? (isChamp ? 76 : 64) : isChamp ? 118 : 106;
    const row = panel(root, 0, rowY, rowW, rowH, {
      fill: isChamp ? '#164736' : THEME.panel,
      alpha: 242,
      radius: wide ? 18 : 22,
      border: isChamp ? THEME.gold : THEME.border,
      borderAlpha: isChamp ? 235 : 140,
    });

    const medalX = wide ? -330 : -264;
    const avatarX = wide ? -250 : -172;
    const nameX = wide ? -194 : -108;
    const scoreX = wide ? 344 : 280;

    // Rank medallion
    const medalColor = RANK_COLORS[i] ?? THEME.panelSoft;
    const medalR = wide ? (isChamp ? 22 : 19) : isChamp ? 28 : 24;
    const medal = circle(
      row,
      medalX,
      0,
      medalR,
      medalColor,
      i < 3 ? 255 : 220,
      isChamp ? THEME.goldBright : undefined,
      2,
    );
    if (isChamp) {
      drawIcon(medal, 'crown', 0, 1, wide ? 20 : 26, THEME.bgDeep);
    } else {
      label(medal, String(i + 1), 0, 0, wide ? 19 : 24, i < 3 ? THEME.bgDeep : THEME.muted, { bold: true });
    }

    // Avatar
    const avR = wide ? (isChamp ? 28 : 23) : isChamp ? 39 : 35;
    if (isChamp) ring(row, avatarX, 0, avR + 4, THEME.gold, 2.5, 220);
    avatar(row, entry.avatar, avatarX, 0, avR);

    // Nickname & Champ tag
    if (isChamp) {
      label(row, entry.nickname, nameX, wide ? 12 : 16, wide ? 24 : 30, THEME.text, {
        bold: true,
        align: 'left',
        maxWidth: wide ? 320 : 224,
      });
      label(row, '本场大赢家', nameX, wide ? -15 : -20, wide ? 16 : 20, THEME.gold, {
        bold: true,
        align: 'left',
        maxWidth: 200,
      });
    } else {
      label(row, entry.nickname, nameX, 0, wide ? 23 : 29, THEME.text, {
        bold: true,
        align: 'left',
        maxWidth: wide ? 320 : 224,
      });
    }

    // Score
    const scoreStr = entry.score > 0 ? `+${entry.score}` : String(entry.score);
    const scoreColor = entry.score > 0 ? THEME.goldBright : entry.score < 0 ? THEME.coral : THEME.muted;
    label(row, scoreStr, scoreX, 0, wide ? (isChamp ? 34 : 28) : isChamp ? 44 : 38, scoreColor, {
      bold: true,
      align: 'right',
      maxWidth: wide ? 180 : 152,
    });

    row.setScale(scale, scale, 1);
    const op = setOpacity(row, 0);
    row.setPosition(0, rowY - 22);
    tween(row)
      .delay(i * 0.06)
      .to(0.26, { position: new Vec3(0, rowY, 0) }, { easing: 'cubicOut' })
      .start();
    tween(op)
      .delay(i * 0.06)
      .to(0.22, { opacity: 255 }, { easing: 'quadOut' })
      .start();
  });

  const action = {
    y: wide ? -304 : -520,
    width: wide ? 364 : 310,
    height: wide ? 72 : 98,
    radius: wide ? 18 : 22,
    size: wide ? 27 : 31,
  };
  const x = wide ? 196 : 168;
  button(root, {
    ...action,
    name: 'home',
    text: '返回大厅',
    hotkey: 'Enter',
    x: -x,
    fill: THEME.secondary,
    onClick: back,
  });
  button(root, {
    ...action,
    name: 'rematch',
    text: rematch ? '原班人马再来一局' : '等待房主再开一局',
    x,
    fill: THEME.primary,
    border: THEME.gold,
    enabled: !!rematch,
    onClick: () => rematch?.(),
  });
}

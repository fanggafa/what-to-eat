<script setup lang="ts">
/**
 * 「喜欢吃 / 不喜欢吃」心形按钮 —— 管的就是菜品的启用状态。
 *
 * 原先它是「候选池管理」页上的东西 —— 而候选池管理列的就是全部菜品，
 * 和菜谱页是同一份数据、同一批菜名，两页重复到只差一个开关。
 * 用户的原话：「我的菜谱和候选池管理有点重复了，把候选池管理删了吧，
 * 那个启用停用按钮改到我的菜谱，菜品页收藏按钮左边即可」。
 *
 * ## 五代演进，每一代都是被用户指出来才改的
 *
 * **第一代（1.9.3）：一个 40×24 的圆角滑块。** 左右各一个圆圈，**不写任何字**。
 * 用户截图圈出来说「菜品的按钮没提示不知道作用」—— 没碰过的人不知道它管什么
 * （收藏？分享？删除？），也不知道现在是什么状态（得先记住「左=关」这个约定）。
 *
 * **第二代（1.9.4 第一版）：「启用 ｜ 停用」两段并排。** 两个词一直可见，
 * 当前状态那段实心高亮。作用确实说清了，但用户又指出
 * 「这个 ui，文字占位置太多，效果太差了」—— 量一下就知道他说得对：
 * 在转盘结果卡上，两段共占 **84px**，加上 34px 的星标，这一组吃掉动作行
 * 302px 里的 **126px（42%）**，把主按钮挤到只剩 75px，文字被迫折成两行。
 *
 * **第三代（1.9.4 末）：单药丸按钮，只显示**当前**状态。** 一个胶囊，写着
 * 「启用」或「停用」，左边一个小圆点。宽度降到 50px，状态一眼可见。
 * 中途试过写「已启用 / 已停用」，用户否掉了：「加个已，按钮太长了，不好看」。
 *
 * **第四代（1.9.5）：和收藏星同尺寸的圆钮。** 用户的原话是
 * 「启停按钮也做成和收藏按钮一样大小的圆形，统一一下」——
 * 收藏星是 34×34 的圆，启停却是个 50×26 的胶囊，两个并排放在卡片右上角，
 * 一个圆一个长条，怎么对齐都别扭。两个词照旧写在圆里（10.5px）。
 *
 * **第五代（1.14.3，现在）：一颗心，一个字都不写。** 用户的原话是
 * 「启停按钮做成心型，不要文字了，默认是红色，代表喜欢吃，
 * 点一下是灰心，代表不喜欢吃，背景色也改」。
 *
 * 这一代不是又在折腾外观，是把**语义**换掉了。「启用 / 停用」是机器话，
 * 用户脑子里想的是「这道菜我爱不爱吃」；一旦用这块东西自己表达喜好，
 * 两个字就多余了 —— 红心就是「爱吃」，灰心就是「不爱」，一颗心说完了。
 * 而且心脏了两个字，34px 的圆里能画一颗 18px 的心，比 10.5px 的两个字
 * 好认得多（第四代那两个字在手机上确实要凑近看）。
 *
 * ## 状态怎么表达：三通道，不是只换颜色
 *
 *   1. **形状**：爱吃 = 实心心，不爱 = 描边心（同一条路径，只切 fill）；
 *   2. **底色**：爱吃 = --candy-berry 浅树莓，不爱 = --seg-fill 中性灰；
 *   3. **心色**：--candy-berry-ink 深树莓 / --ink-soft 深灰。
 *
 * 只换心色是不够的 —— 两团深色在 34px 里差别很弱（扫一眼分不出）。
 * 底色换色相才是余光能捕捉到的那个信号，这正是用户说的「背景色也改」。
 *
 * ## 语义仍然是「启用状态」
 *
 * 视觉上说「爱吃」，数据上落地的还是 `isEnabled`：不爱吃 = 停用 = 不进转盘。
 * 所以 `role="switch"` + `aria-checked` 保持不变，屏幕阅读器读到的
 * 仍然是「某菜 喜欢吃，开关，已选中 / 未选中」—— 状态可读，不靠猜颜色。
 *
 * ## 无障碍
 *
 * `aria-label` 由调用方给（「红烧肉 喜欢吃」）。
 */
const props = defineProps<{
  /** 是否启用（= 喜欢吃） */
  on: boolean
  /** 无障碍标签用（「红烧肉 喜欢吃」） */
  label: string
  /** 深色卡（转盘结果那种）上用浅色描边 */
  flat?: boolean
}>()

const emit = defineEmits<{ toggle: [next: boolean] }>()

/**
 * 点一下就切到**相反**状态。
 *
 * 这里和两段式那一代不同：两段式时点「已经是当前状态」的那段要静默忽略
 * （否则每次误触都写库、弹 toast）。现在只有一个按钮，它唯一合理的含义
 * 就是「切过去」，没有误触歧义 —— 点它就是想改。
 */
function flip(): void {
  emit('toggle', !props.on)
}

// 心形：24×24 画布，左右对称，凹口在 (12, 5.09)，尖角在 (12, 21.35)。
// 和收藏星用同一套「同一条路径、只切 fill/stroke」的做法，切换时不跳动。
const HEART =
  'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z'
</script>

<template>
  <button
    type="button"
    class="seg"
    :class="{ 'seg--on': on, 'seg--flat': flat }"
    role="switch"
    :aria-checked="on"
    :aria-label="label"
    @click.stop="flip"
  >
    <!-- 不写文字：红心 = 爱吃，灰（描边）心 = 不爱吃。 -->
    <svg
      class="seg__heart"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path
        :d="HEART"
        :fill="on ? 'currentColor' : 'none'"
        stroke="currentColor"
        stroke-width="2"
        stroke-linejoin="round"
      />
    </svg>
  </button>
</template>

<style scoped>
/*
 * 尺寸和收藏星严格对齐：34 × 34 的圆。
 *
 * 这个 34 同时出现在 `style.css` 的 `.favbtn`（width/height: 34px）里。
 * 之所以没有抽成 CSS 变量：两者分属不同文件、不同组件，
 * 加一个跨文件的变量会把「这个数字是什么」的答案推到别处；
 * 而 34 这个值本身有理由好记（44px 触控下限内的紧凑圆钮）。
 * 真要改，`DishActions` 的竖排间距会立刻错位 —— e2e 有断言盯着两边相等。
 *
 * 配色两组都是既有值，没有重新发明数字（见 scripts/check-palette.mjs）：
 *   不爱吃 = --seg-fill 底 + --ink-soft 描边心，**6.39:1**；
 *   爱吃   = --candy-berry 底 + --candy-berry-ink 实心，**4.84:1**。
 * 两态底色之间 1.29:1 —— 形状之外的第二通道，保证「换了」看得出来。
 */
.seg {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 50%;
  background: var(--seg-fill);
  color: var(--ink-soft);
  border: 1px solid rgba(201, 62, 96, 0.18);
  transition: background 0.18s ease, color 0.18s ease, border-color 0.18s ease,
    transform 0.12s ease;
}

.seg:active {
  transform: scale(0.92);
}

.seg__heart {
  display: block;
  /* 未选中时那颗描边心压灰底略偏灰，给一点透明降下去，
     避免描边心和收藏星的可见重量抢注意力。 */
  opacity: 0.92;
  transition: opacity 0.18s ease, transform 0.14s ease;
}

/*
 * 爱吃态：浅树莓底 + 深树莓实心 —— 和收藏星的「浅底 + 深墨」是同一套语言，
 * 只是一红一金，读起来是两种状态而不是两个不同控件。
 */
.seg--on {
  background: var(--candy-berry);
  color: var(--candy-berry-ink);
  border-color: transparent;
}

.seg--on .seg__heart {
  opacity: 1;
}

/*
 * 深色卡（转盘结果 / 详情页 hero）上：
 * 底色提亮成半透明白，不爱吃用浅白描边心（压在深底上足够），
 * 爱吃仍是 --candy-berry —— 浅糖果底在深底上反而更跳（6.5:1）。
 */
.seg--flat:not(.seg--on) {
  background: rgba(255, 255, 255, 0.16);
  color: rgba(255, 255, 255, 0.9);
  border-color: rgba(255, 255, 255, 0.24);
}

.seg--flat.seg--on {
  background: var(--candy-berry);
  color: var(--candy-berry-ink);
  border-color: transparent;
}
</style>

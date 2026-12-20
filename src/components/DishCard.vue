<script setup lang="ts">
import { computed } from 'vue'
import { candyClass, candyTone } from '@/utils/common'

/**
 * 菜品卡片。**全站只有这一套**。
 *
 * 以前有三份各写各的：菜谱页的 `.recipe`、食材页推荐里的 `.recipe`、
 * 转盘结果的 `.result__head`。三处的图标底托算法不同、标签顺序不同
 * （有的 口味→餐段、有的 口味→分类→餐段、有的 口味→分类），
 * 同一道「宫保鸡丁」在三个页面长得不一样，改一处也带不动另外两处。
 *
 * 现在收成一个组件：图标、菜名、徽标、标签行、食材行。
 * 页面之间只差三个开关 —— 深色（最佳匹配）、是否显示食材行、右上角动作插槽。
 *
 * ## 标签顺序固定为 分类 → 口味 → 餐段
 *
 * 用户提的顺序。道理也顺：先看「这是什么菜」（家常菜 / 汤羹），
 * 再看「什么味道」，最后才是「什么时候吃」。分类用中性灰底，
 * 口味用马卡龙色，餐段用主题粉 —— 三行信息的份量依次递减，不会互相抢。
 *
 * 分类最多显示 3 个：绝大多数菜只挂 1～2 个，但全挂上去在三分类的菜上
 * 会挤到第二行，把卡片撑高。
 */
const props = withDefaults(
  defineProps<{
    name: string
    flavorTags?: string[]
    categoryTags?: string[]
    mealLabels?: string[]
    ingredients?: string[]
    /** 图标文字（emoji）。不传就按菜名取 */
    icon?: string
    /** 深色「最佳匹配」配色 */
    featured?: boolean
    /** 只借用深色配色，不画自己的背景（宿主卡片已经是深色时用） */
    flat?: boolean
    /** 菜名右侧的小徽标，比如「最佳匹配」 */
    badge?: string
  /**
   * 「这道菜被停用了」—— 名字变灰、图标去色、挂一枚灰的「已停用」。
   *
   * 1.16.0 之前停用的菜和正常菜**长得一模一样**：菜谱页 888 张卡里
   * 停用那道没有任何标记，只有右上角那颗心的实心/空心不同 ——
   * 而那是个 17px 的图标，在一张 132px 高的卡上，用户根本不会拿去当
   * 「这道菜现在不参与转盘」的判据。结果就是：转盘页抽不到它，
   * 用户以为是运气，其实是自己以前把它关掉了。
   *
   * 为什么不做成整张卡半透明：卡片是白底 + 淡粉描边，压到 0.6 透明度之后
   * 描边几乎看不见，卡片像「没渲染完」而不是「被停用」。只用文字变色 +
   * 一枚明确的灰色徽章，比整卡变淡更像一个**状态**而不是一个渲染事故。
   */
  dimmed?: boolean
    /**
     * 做法预览（一行一步的多行字符串，由 `utils/dish-text.ts` 的 `stepPreview` 切好）。
     *
     * 为什么用 prop 而不是让页面往默认插槽里塞一个 `<p class="dishcard__steps">`：
     * scoped CSS 的作用域是**编译期**按模板归属打的。页面模板里的
     * `<p class="dishcard__steps">` 只会带上那个页面的 scope id，
     * 匹配不到 `DishCard.vue` 里的 `.dishcard__steps[data-v-组件]` 规则 ——
     * 关键的那条 `white-space: pre-line` 直接不生效，换行被折叠成空格，
     * 两行做法挤成一整段。这个 bug 就是这么来的（e2e 抓到「1 行」）。
     *
     * 宿主给了 class 也无济于事：class 是给宿主自己的 scoped 规则用的，
     * 组件内部的规则不会因此认识它。所以元素必须画在组件里，页面只给文本。
     */
    steps?: string
  }>(),
  {
    flavorTags: () => [],
    categoryTags: () => [],
    mealLabels: () => [],
    ingredients: () => [],
    icon: '',
    featured: false,
    flat: false,
    badge: '',
    steps: '',
  },
)

/** 分类标签最多三个，再多就把卡片撑高一行 */
const shownCategories = computed(() => props.categoryTags.slice(0, 3))

/** 图标底托取口味第一个字的色；没有口味就取菜名，保证永远有色 */
const tone = computed(() => candyTone(props.flavorTags[0] || props.name))
</script>

<template>
  <!--
    `.card` 由宿主页面通过 class 传进来（列表项要 margin-bottom，弹窗里不要），
    组件本身不写死卡片外观 —— 但深色模式必须自带背景，
    否则「最佳匹配」四个字找不到对应的底色。
  -->
  <article
    class="dishcard"
    :class="{ 'dishcard--featured': featured, 'dishcard--flat': flat, 'dishcard--dimmed': dimmed }"
  >
    <div class="dishcard__head">
      <span class="dishcard__emoji" :class="`dishcard__emoji--${tone}`">{{ icon }}</span>

      <div class="dishcard__main">
        <div class="dishcard__name-row">
          <h2 class="dishcard__name">{{ name }}</h2>
          <span v-if="badge" class="dishcard__badge">{{ badge }}</span>
          <!--
            停用徽章用文字而不是只靠变色：颜色是辅助，字才是判据。
            这条在任何亮度、任何色觉下都能读出来。
          -->
          <span v-if="dimmed" class="dishcard__badge dishcard__badge--off">已停用</span>
        </div>

        <div v-if="shownCategories.length || flavorTags.length || mealLabels.length" class="dishcard__tags">
          <span v-for="c in shownCategories" :key="`c-${c}`" class="tag">{{ c }}</span>
          <span v-for="f in flavorTags" :key="`f-${f}`" class="tag" :class="candyClass(f)">{{ f }}</span>
          <span v-for="m in mealLabels" :key="`m-${m}`" class="tag tag--primary">{{ m }}</span>
        </div>
      </div>

      <!-- 右上角动作位（启用开关 + 收藏星）。转盘弹窗把它放在底部按钮行里，就不传这个插槽。 -->
      <div v-if="$slots.action" class="dishcard__actions">
        <slot name="action" />
      </div>
    </div>

    <!--
      食材行的两种排法，按「有没有底行入口」二选一，同一张卡只会出现一种：

      ① 没有 `#foot` 插槽（菜谱列表）：食材自己占一行，就是下面这条 `.dishcard__meta`。
      ② 有 `#foot` 插槽（食材页推荐卡、我的页今日推荐）：「主要食材：…」靠左、
         入口靠右，并成**同一行**。

      为什么必须并成一行：入口独占一行时一张卡白吃 26px（含 margin），
      而「露几行做法、把推荐位填满而不是填高」正是这类卡的设计目标；
      它也不是卡上的主操作（主操作是点进详情）。

      这两种排法原先一个在这里、一个在食材页模板里手写（`.recipe__foot`）。
      「我的」页要做同样的底行时就得抄第二份 —— 所以收进组件。
    -->
    <p v-if="ingredients.length && !$slots.foot" class="dishcard__meta">{{ ingredients.join('、') }}</p>

    <!-- 做法预览：一行一步。元素必须在这里，理由见 props 里 `steps` 的注释 -->
    <p v-if="steps" class="dishcard__steps">{{ steps }}</p>

    <!-- 卡片正文（步骤、说明、自定义内容） -->
    <slot />

    <div v-if="$slots.foot" class="dishcard__foot">
      <p v-if="ingredients.length" class="dishcard__ings">
        <span class="dishcard__ings-label">主要食材：</span>{{ ingredients.join('、') }}
      </p>
      <slot name="foot" />
    </div>
  </article>
</template>

<style scoped>
/*
 * 卡片外观自带，不依赖宿主的 `.card`。
 *
 * 依赖 `.card` 的话，哪个页面忘了加这个 class 就会掉成一张没有底色的白纸；
 * 而转盘弹窗里的卡片本身就是深色的，再套一层 `.card` 又要靠 `--flat` 抵消。
 * 自己带一份，`--flat` 只负责摘掉外壳。
 */
.dishcard {
  background: var(--card);
  border: 1px solid rgba(249, 185, 200, 0.35);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
  padding: 14px;
}

/* 深色「最佳匹配」：整页唯一一块深色，比再叠一层彩色更抓眼 */
.dishcard--featured {
  background: linear-gradient(140deg, #3a2f33 0%, #4a3a3f 100%);
  border-color: transparent;
  color: #fff;
}

.dishcard--flat {
  background: none;
  border: none;
  box-shadow: none;
  padding: 0;
}

/*
 * 右上角动作位。默认只有一个收藏星，菜谱页现在多一个启用开关，排在它左边。
 * 用 flex 而不是各页面自己写 margin —— 两个控件的高度不同（24 / 34），
 * 靠 align-items:center 才能让它们的中线对齐。
 */
.dishcard__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.dishcard__head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

/*
 * 图标底托：每个图标垫一块跟口味同色的糖果底。
 * 光秃秃一个 emoji 挂在左边，整列卡片的左边缘是一条灰白，扫起来没有节奏；
 * 加底托之后一列颜色跳着下来，能一眼定位。
 */
.dishcard__emoji {
  flex-shrink: 0;
  width: 42px;
  height: 42px;
  display: grid;
  place-items: center;
  border-radius: 13px;
  font-size: 23px;
  line-height: 1;
  background: var(--candy-berry);
}

.dishcard__emoji--peach {
  background: var(--candy-peach);
}

.dishcard__emoji--lemon {
  background: var(--candy-lemon);
}

.dishcard__emoji--mint {
  background: var(--candy-mint);
}

.dishcard__emoji--sky {
  background: var(--candy-sky);
}

.dishcard__emoji--taro {
  background: var(--candy-taro);
}

.dishcard__main {
  flex: 1;
  min-width: 0;
}

.dishcard__name-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dishcard__name {
  font-size: 16px;
  font-weight: 700;
}

.dishcard__badge {
  font-size: 10px;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--primary-soft);
  color: var(--primary-dark);
  font-weight: 700;
  flex-shrink: 0;
}

.dishcard__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

.dishcard__meta {
  font-size: 12px;
  color: var(--muted);
  margin-top: 8px;
  line-height: 1.6;
}

/*
 * 做法预览（卡片正文里那两行）。
 *
 * 一行一步。`steps` 里存的是换行分隔的步骤串，但 <p> 默认折叠换行 ——
 * 不写这一条，五步会挤成一整段（截图里就是一大坨字）。
 * pre-line 而不是 pre-wrap：保留换行、但允许自动折行，长句子才不会顶出卡片。
 */
.dishcard__steps {
  font-size: 13px;
  color: var(--ink-soft);
  line-height: 1.6;
  margin-top: 10px;
  white-space: pre-line;
}

/* 深色卡上的做法：比标题暗一档的暖灰粉，不用纯白（纯白会盖过菜名） */
.dishcard--featured .dishcard__steps {
  color: #ecd9dd;
}

/*
 * 底行：食材靠左、入口靠右。
 *
 * `align-items: baseline` 而不是 center —— 左边是 12px 的食材摘要（可能被
 * 省略号截断），右边是 12px 的链接，两边字号相同但行高不同；
 * 按基线对齐才能让「主要食材：」和「查看完整做法」看起来在同一条线上。
 */
.dishcard__foot {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-top: 6px;
}

/*
 * 食材摘要吃满剩余宽度，超出就省略。
 *
 * 不换行是关键：这一行允许换行的话，食材一长就会把入口挤到下一行，
 * 又回到「入口独占一行、白吃 26px」的老问题。
 * `min-width: 0` 不能省：flex 子项的默认 `min-width: auto` 会让它
 * 撑到内容宽度，`overflow: hidden` 就永远不生效。
 */
.dishcard__ings {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/*
 * 「主要食材：」这个前缀比正文再浅一档。
 * 它是标签不是内容 —— 和右侧的食材名同色的话，整行读起来是两个并列的成分。
 */
.dishcard__ings-label {
  color: #a2909a;
}

/* 深色卡上的标签：白底半透明，保留糖果色的区分度又不刺眼 */
.dishcard--featured .tag {
  background: rgba(255, 255, 255, 0.16);
  color: #ffe3ea;
}

.dishcard--featured .dishcard__meta,
.dishcard--featured .dishcard__ings {
  color: #ecd9dd;
}

.dishcard--featured .dishcard__ings-label {
  color: #b9a2a8;
}

/*
 * 停用态。
 *
 * 只调三处：名字转 --muted、图标压一点并去色、徽章用中性灰。
 * 卡片底色和描边**不动** —— 它仍然在列表里、仍然可点进去看做法，
 * 只是不再参与转盘。把整张卡做得像不可用，会让人以为点不开。
 */
.dishcard--dimmed .dishcard__name {
  color: var(--muted);
}

.dishcard--dimmed .dishcard__emoji {
  opacity: 0.5;
  filter: grayscale(0.8);
}

/*
 * 中性灰而不是 --primary-soft 粉：这个徽章说的是「不参与」，
 * 用主题色会让它看起来像一个**推荐**标签。
 */
.dishcard__badge--off {
  background: var(--neutral-fill);
  color: var(--muted);
}
.dishcard--featured .dishcard__badge {
  background: var(--candy-berry);
  color: var(--candy-berry-ink);
}
</style>

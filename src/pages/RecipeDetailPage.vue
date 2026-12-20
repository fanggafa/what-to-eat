<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useDishStore, useUiStore } from '@/stores'
import { ERR_PRESET_LOCKED } from '@/db'
import { MEAL_LABELS, MEAL_ORDER } from '@/types'
import { candyClass } from '@/utils/common'
import { dishIcon } from '@/utils/dish-icon'
import { PREP_GROUP_LABELS, groupPrep } from '@/utils/shopping'
import { useMealPlan } from '@/composables/useMealPlan'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import EmptyState from '@/components/EmptyState.vue'
import TopBar from '@/components/TopBar.vue'
import DishActions from '@/components/DishActions.vue'

const route = useRoute()
const router = useRouter()
const dishStore = useDishStore()
const ui = useUiStore()

const recipeId = computed(() => String(route.params.id ?? ''))
/** 详情页读的就是候选池里的那条菜品记录，与转盘、菜谱页是同一个 id */
const recipe = computed(() => dishStore.byId(recipeId.value))

/**
 * 把「小标题：正文」拆开。
 *
 * 详情页要的是「**准备鸡蛋**：将鸡蛋打入碗中…」这种一眼能扫的排版，
 * 而不是一整段黑字。冒号前的短词当小标题（限 12 字以内，避免把
 * 「小碗调汁：两勺生抽…」这类偶尔出现在正文里的冒号也误判成标题），
 * 超长或没有冒号就整行当正文。
 */
function splitTitle(line: string): { title: string; text: string } {
  const i = line.search(/[：:]/)
  if (i <= 0 || i > 12) return { title: '', text: line }
  return { title: line.slice(0, i), text: line.slice(i + 1) }
}

const plainLines = (v: string): string[] =>
  v
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)

/*
 * 食材准备按用途分组：主料 / 配菜 / 调料 / 其他。
 *
 * 分组逻辑在 `@/utils/shopping` 里，**买菜页用的是同一个函数** ——
 * 用户的原话是「食材准备没分类，能不能分为主菜，配菜，调料，其他等等几项，
 * 然后买菜那边关联就可以按分类来确定需要购买的菜品」。
 * 两边各写一套的话，详情页说番茄是主料、买菜页说它是配菜，迟早对不上。
 *
 * 原来这里有一个 `prepLines`（整段 prep 平铺成行），1.13.0 删掉了：
 * 分组之后模板改用 `prepSections`，留着它没人读，只是死代码。
 */
const prepGroups = computed(() =>
  groupPrep(
    recipe.value?.prep ?? '',
    recipe.value?.ingredientTags ?? []
  )
)

/** 只要有内容的组才渲染 —— 番茄炒蛋不该出现一个空的「配菜」标题。 */
const prepSections = computed(() =>
  PREP_GROUP_LABELS.map(({ key, label }) => ({ key, label, items: prepGroups.value[key] })).filter(
    (s) => s.items.length > 0
  )
)

/** 食材总项数，显示在标题右边。 */
const prepCount = computed(() => prepSections.value.reduce((n, s) => n + s.items.length, 0))

const steps = computed(() => plainLines(recipe.value?.steps ?? '').map(splitTitle))

const tipLines = computed(() => plainLines(recipe.value?.tips ?? ''))

const mealLabels = computed(() => {
  const list = recipe.value?.mealTimes ?? []
  return MEAL_ORDER.filter((m) => list.includes(m)).map((m) => MEAL_LABELS[m])
})

/**
 * 启用 / 收藏改完后的回填。
 *
 * `recipe` 是 computed，直接从 store 里取 —— store 换了对象它就跟着变，
 * 所以这里真的什么都不用做。留着这个具名函数是为了让下一个人
 * 不用再想一遍「改完状态要不要同步」。
 */
function onDishChanged(): void {}

/*
 * ── 记到买菜清单（1.15.0）─────────────────────────────────────────────
 *
 * 用户在这一版开场说的是「使用逻辑上有很多问题，帮我优化」。实测抓到的
 * 最硬一条：**这一页没有任何办法把一道菜变成采购清单**。
 *
 * 全仓 `addPlan` 原本只有转盘页一处在调 —— 也就是说用户翻菜谱、
 * 看到一道想做的菜，唯一的落地方式是退回转盘、让机器重新抽一次，
 * 抽到了才算数。转盘是「帮我决定」，它不该是唯一的入口。
 *
 * 行为和转盘页**共用** `useMealPlan`（餐次推荐、防连点、写库都在那里），
 * 这里只决定「记完留在原地」：`to: null`。
 * 从转盘过来是「决定完了顺势去买菜」，从这里过来是「我在翻菜谱，
 * 先存下来」—— 跳走会打断他继续翻，而且他多半还想再看两眼做法。
 */
const { pickedMeal, savedPlanId, pickMeal, saveToList } = useMealPlan(
  () => recipe.value
)

/**
 * 删除这道菜。
 *
 * 二次确认走自绘弹层而不是 window.confirm：PWA 以 standalone 模式启动时
 * 系统会静默拦掉 confirm 并返回 false，点了看起来没反应。
 */
const confirmingRemove = ref(false)

function askRemoveRecipe(): void {
  if (!recipe.value) return
  if (recipe.value.isPreset) {
    ui.showToast(ERR_PRESET_LOCKED)
    return
  }
  confirmingRemove.value = true
}

async function confirmRemoveRecipe(): Promise<void> {
  confirmingRemove.value = false
  if (!recipe.value) return
  try {
    await dishStore.remove(recipe.value.id)
    ui.showToast('已删除')
    router.replace('/recipes')
  } catch {
    ui.showToast('删除失败，请重试')
  }
}

onMounted(() => {
  /*
   * 兜住 load 的 reject：不兜的话 `loaded` 永远为 false，
   * 而上面的空状态又要求 `dishStore.loaded` —— 两者一叠加就是纯白屏。
   * 失败时把 loaded 置真，让「找不到 / 可能已被删除」正常显示出来，
   * 至少是一条能读的信息。
   */
  void dishStore.load().catch(() => {
    dishStore.loaded = true
  })
})
</script>

<template>
  <div class="page page--with-topbar page--no-nav">
    <TopBar :title="recipe ? recipe.name : '菜谱详情'" fallback="/recipes">
      <template #right>
        <router-link
          v-if="recipe"
          :to="`/recipes/${recipe.id}/edit`"
          class="topbar-edit"
        >
          编辑
        </router-link>
      </template>
    </TopBar>

    <template v-if="recipe">
      <section class="card hero">
        <!--
          收藏星挪到卡片右上角（原来在中间、图标和菜名下面单独占一行）。
          它夹在「图标 / 菜名 / 标签」中间会把视觉重心拉成一条竖线，
          而收藏是个次要动作，占一整行只为了放一颗 34px 的星，很浪费高度。
          挪到角上之后卡片矮了一整行，读取顺序也回到「这是个什么菜」优先。
        -->
        <!--
          右上角一组动作：启用开关 + 收藏星，顺序固定在收藏左边。
          收藏星原先单独钉在角上；候选池页删掉之后启用开关也要有地方放，
          于是把角上改成一行 flex —— 用 right/top 定位整组，
          而不是给两个控件各写一套定位（那样两者的中线永远对不齐）。
        -->
        <div class="hero__actions">
          <!--
            和菜谱卡、转盘结果卡同一套 `DishActions`。
            这里开 `removable`：详情页是**取消收藏的正式入口** ——
            一屏能看到这道菜的全部信息，误点也马上看得见状态变了。
            列表卡上不开这个（点错一下就把攒的收藏清了）。
          -->
          <DishActions
            :dish="recipe"
            removable
            :star-size="17"
            @toggled="onDishChanged"
            @favorited="onDishChanged"
          />
        </div>

        <span class="hero__emoji">{{ dishIcon(recipe.name, recipe.ingredientTags) }}</span>
        <h2 class="hero__name">{{ recipe.name }}</h2>
        <div v-if="recipe.flavorTags.length || mealLabels.length" class="hero__tags">
          <span v-for="t in recipe.flavorTags" :key="t" class="tag" :class="candyClass(t)">{{ t }}</span>
          <span v-for="m in mealLabels" :key="m" class="tag tag--primary">{{ m }}</span>
        </div>
      </section>

      <!--
        「就吃这个」：把这道菜记进买菜清单（1.15.0）。

        放在首卡下面、食材准备上面 —— 这是整页第二显眼的位置，
        而它的确是这一页除「看做法」之外唯一有后果的动作。
        再往下塞到「制作步骤」后面的话，用户得先读完做法才看得到它，
        可「要不要买它」这个决定通常在扫食材时就已经做完了。

        餐次用胶囊而不是下拉：四个选项一眼全在，点一下换一格，
        和转盘结果卡是**同一套交互**（同一个 `useMealPlan`）。
        不弹「请选择餐次」对话框：多数时候推荐值就是对的，
        为它多一次点击不值得。
      -->
      <section class="card block plan-cta">
        <h3 class="block__title">
          想吃这道？
          <span class="block__count">记到买菜清单</span>
        </h3>
        <div class="plan-cta__meals" role="group" aria-label="记到哪一餐">
          <button
            v-for="meal in MEAL_ORDER"
            :key="meal"
            type="button"
            class="plan-cta__meal"
            :class="{ 'plan-cta__meal--on': meal === pickedMeal }"
            :aria-pressed="meal === pickedMeal"
            :aria-label="`记到${MEAL_LABELS[meal]}`"
            :disabled="!!savedPlanId"
            @click="pickMeal(meal)"
          >
            {{ MEAL_LABELS[meal] }}
          </button>
        </div>
        <button
          type="button"
          class="btn btn--primary btn--block plan-cta__save"
          :class="{ 'plan-cta__save--done': savedPlanId }"
          :disabled="!!savedPlanId"
          @click="saveToList({ to: null })"
        >
          {{ savedPlanId ? '已记到清单' : '就吃这个，去备菜' }}
        </button>
        <p class="plan-cta__note">
          记下之后到「买菜」页，这一餐要买的食材都在那儿。
        </p>
      </section>

      <section class="card block">
        <h3 class="block__title">
          食材准备
          <span v-if="prepCount" class="block__count">{{ prepCount }} 项</span>
        </h3>
        <template v-if="prepCount">
          <div v-for="section in prepSections" :key="section.key" class="prepgroup">
            <h4 class="prepgroup__title">{{ section.label }}</h4>
            <ul class="prep dot-list">
              <li v-for="(item, i) in section.items" :key="i">
                {{ item.rawName }}<template v-if="item.amount">：{{ item.amount }}</template>
              </li>
            </ul>
          </div>
        </template>
        <p v-else-if="recipe.ingredientTags.length" class="block__text">{{ recipe.ingredientTags.join('、') }}</p>
        <p v-else class="muted small">还没有填写食材</p>
      </section>

      <section class="card block">
        <h3 class="block__title">制作步骤</h3>
        <ol v-if="steps.length" class="steps">
          <li v-for="(step, i) in steps" :key="i">
            <strong v-if="step.title" class="steps__title">{{ step.title }}：</strong>{{ step.text }}
          </li>
        </ol>
        <p v-else class="muted small">还没有填写步骤</p>
      </section>

      <section v-if="tipLines.length" class="card block">
        <h3 class="block__title">小贴士</h3>
        <ul class="tips dot-list">
          <li v-for="(tip, i) in tipLines" :key="i">{{ tip }}</li>
        </ul>
      </section>

      <button v-if="!recipe.isPreset" type="button" class="btn btn--ghost btn--block delete" @click="askRemoveRecipe">删除这道菜</button>
    </template>

    <!--
      空状态必须等数据读完再判断。
      
      早先是裸的 `v-else`：`recipe` 是 store 上的 computed，首帧 store 还是空的，
      于是直接打开 /#/recipes/xxx（书签、刷新、分享链接都会这样）时，
      页面会先画一句「没有找到这道菜谱 · 可能已经被删除了」，
      等 IndexedDB 读完才snap成真正的菜谱 —— 用户被告知自己的菜被删了。
      
      现在用 `dishStore.loaded` 把时序分开：没读完什么都不显示（TopBar 还在，
      不会白屏），读完且确实没有才说找不到。
    -->
    <EmptyState v-else-if="dishStore.loaded" card>
      <template #icon>🍽️</template>
      <p>没有找到这道菜谱</p>
      <p class="small">可能已经被删除了</p>
      <template #action>
        <router-link to="/recipes" class="btn btn--soft btn--sm">回菜谱列表</router-link>
      </template>
    </EmptyState>

    <ConfirmDialog
      :open="confirmingRemove"
      title="删除这道菜？"
      :message="recipe ? `「${recipe.name}」会从菜谱和候选池一起移除，不可恢复。` : ''"
      confirm-text="删除"
      danger
      @confirm="confirmRemoveRecipe"
      @cancel="confirmingRemove = false"
    />
  </div>
</template>

<style scoped>
.topbar-edit {
  font-size: 14px;
  font-weight: 600;
  color: var(--primary-dark);
  padding: 8px 6px;
}

.hero {
  position: relative;
  text-align: center;
  padding: 22px 16px;
}

/*
 * 收藏按钮：本体是全局 `.favbtn`，和菜谱卡、转盘结果卡同一个原件，
 * 现在钉在卡片右上角。
 *
 * 早先这里自己写了一套：`border: 1px solid var(--line)`、`background: var(--surface)`、
 * `color: var(--ink-2)` —— 这三个变量**根本没定义过**（是早期设计稿的残渣），
 * 于是边框、底色、字色集体失效，只剩一个「☆ 收藏」的裸文字浮在卡片中间。
 * 改成全局原件之后又留了一次「带文字的胶囊」，和另外两处还是不一样；
 * 现在三处都是同一颗圆星，靠 aria-label 承担文字说明。
 */
/*
 * 右上角动作组：启用开关 + 收藏星。
 *
 * 整组定位，而不是给两个控件各写 position —— 两颗控件高度不同（24 / 34），
 * 各定位的话中线永远差几个像素，看起来像没对齐。
 */
/*
 * 右上角动作组：收藏星 + 启用开关，竖排（1.9.5 全站统一）。
 *
 * 整组定位，而不是给两个控件各写 position。
 * 早先这里还写着 `display: flex; align-items: center`（横排）——
 * 现在控件本身已经是竖列，外面再套一行只会让这一组宽 76px、压到标题上，
 * 所以外面这层只负责定位，不再参与排布方向。
 */
.hero__actions {
  position: absolute;
  top: 12px;
  right: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.hero__fav {
  flex-shrink: 0;
}

.hero__emoji {
  font-size: 46px;
  line-height: 1.1;
}

.hero__name {
  font-size: 20px;
  font-weight: 800;
  margin-top: 8px;
}

.hero__tags {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  margin-top: 10px;
}

.block {
  margin-top: 12px;
}

.block__title {
  font-size: 15px;
  font-weight: 700;
  margin-bottom: 8px;
  display: flex;
  align-items: baseline;
  gap: 6px;
}

/* 「7 项」计数：跟在标题后面，比标题轻一档，不抢视线 */
.block__count {
  margin-left: auto;
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
}

/*
 * 食材准备的分组（1.13.0）。
 *
 * 组与组之间只留 10px 空隙，不加分割线 —— 每道菜平均 7 项、
 * 分到 3~4 个组里，每组就一两行，画线会比内容还密。
 * 靠小标题的字号/颜色分层次就够了，和菜谱页的 `.block__title` 是同一套思路。
 */
.prepgroup + .prepgroup {
  margin-top: 10px;
}

.prepgroup__title {
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
  letter-spacing: 0.02em;
  margin-bottom: 2px;
}

.block__text {
  font-size: 14px;
  line-height: 1.7;
}

/*
 * 「·」点列表：食材准备和小贴士共用。
 *
 * 两处原本各写一套完全相同的 `position: relative` + `::before { content: '·' }`，
 * 连 `left: 2px` 和兜底色都一模一样 —— 是同一个排版决定画了两遍。
 * 容器之间的差异（字号、行高、颜色）留在各自的类上，只把点这个共同部分放这里。
 *
 * 为什么是「·」而不是圆形项目符号：和截图里的排版一致，也不会比正文更抢眼。
 */
.dot-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.dot-list > li {
  position: relative;
  padding-left: 14px;
}

.dot-list > li::before {
  content: '·';
  position: absolute;
  left: 2px;
  color: var(--ink-3, #9a8f8a);
}

.prep {
  font-size: 14px;
  line-height: 1.8;
}

.steps {
  margin: 0;
  padding-left: 18px;
  font-size: 14px;
  line-height: 1.8;
}

.steps li + li {
  margin-top: 8px;
}

.steps__title {
  font-weight: 700;
  color: var(--ink-1);
}

.tips {
  font-size: 13px;
  line-height: 1.8;
  color: var(--ink-2);
}

.tips li + li {
  margin-top: 4px;
}

.delete {
  margin-top: 18px;
  color: var(--danger);
}

/*
 * ── 记到买菜清单（1.15.0）──────────────────────────────────────────────
 *
 * 这里的胶囊**故意不复用**转盘结果卡那套 `.result__meal`：
 * 那套长在 `--ink` 深色底上（半透明白底 + 白字），
 * 这一块是普通白卡，硬套过来就是白底上的白胶囊。
 *
 * 但「长得像」这件事要在**形状**上对齐：两边都是圆角胶囊、都在一行里排四个、
 * 选中态都用主色填充。差别只在配色，因为底色不同 —— 这是有理由的差别，
 * 不是两套设计。
 */
.plan-cta__meals {
  display: flex;
  gap: 8px;
  margin: 10px 0 12px;
}

.plan-cta__meal {
  flex: 1;
  min-width: 0;
  padding: 9px 4px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--ink-soft);
  font-size: 13px;
  font-weight: 600;
  transition: background-color 0.16s, color 0.16s, border-color 0.16s;
}

.plan-cta__meal:active {
  transform: scale(0.97);
}

.plan-cta__meal--on {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}

/* 已记下之后整组变灰：状态是「这条已经存进去了」，不是「这里不能点」 */
.plan-cta__meal:disabled {
  opacity: 0.55;
}

.plan-cta__save {
  width: 100%;
}

.plan-cta__save--done {
  background: var(--seg-fill);
  color: var(--ink-soft);
}

.plan-cta__note {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted);
  text-align: center;
}

</style>

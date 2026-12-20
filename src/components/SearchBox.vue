<script setup lang="ts">
import CloseIcon from '@/components/CloseIcon.vue'

/*
 * 搜索框：圆角卡片里一个 🔍 + 一个原生 search input。
 *
 * 为什么要有这个组件：食材页和菜谱页各写了一份，**逐字相同** ——
 * 同样的 `<div class="search">`、同样的 14px 圆角、
 * 同样的 `rgba(249,185,200,0.45)` 描边、同样的 12px 纵向内边距。
 * 连 16 行 CSS 都是复制过去的。用户的原话是
 * 「功能或者ui是一样的，尽量使用一套逻辑代码完成」。
 *
 * 两页真正的差别只有 placeholder 和绑定的变量，所以这两个走 props / v-model。
 */
const model = defineModel<string>({ required: true })

/**
 * 清空。
 *
 * 只把 model 置空，**不**手动 focus。
 *
 * 想当然会写 `input.focus()`（「清空了还想接着搜」），但那会在手机上
 * 把键盘弹出来 —— 用户点 ✕ 的意思是「算了不搜了」，弹键盘正好反着。
 * 想接着搜的人接着打字就行：输入框本来就在原地，点一下就有焦点。
 */
function clear(): void {
  model.value = ''
}

withDefaults(
  defineProps<{
    /** 输入框里的灰字提示。 */
    placeholder: string
    /** 无障碍标签。视觉上被 placeholder 替代，但读屏需要它。 */
    label?: string
  }>(),
  { label: '搜索' },
)
</script>

<template>
  <div class="search">
    <span class="search__icon" aria-hidden="true">🔍</span>
    <!--
      用 `type="text"` 而不是 `type="search"`（1.16.0）。

      改成 text 是因为：那个 `search` 类型会让 Chromium 在框里塞一颗
      **系统自绘**的 ✕（实测颜色是链接蓝，和整站的粉调完全不搭），
      而这颗按钮**在 iOS Safari 上根本不存在**，Android 上也各家一个样。
      也就是说同一个输入框，桌面和手机看到的不是一个东西。

      现在两边都走我们自己这颗，长得一样、行为一样。
      代价是要自己写 role="searchbox" 才能让读屏仍然把它当搜索框 ——
      下面已经补上了。
    -->
    <input
      v-model="model"
      class="search__input"
      type="text"
      inputmode="search"
      enterkeyhint="search"
      role="searchbox"
      :placeholder="placeholder"
      :aria-label="label"
    />
    <!--
      清空按钮（1.16.0）。

      只在**有内容时**出现：空框上挂一颗 ✕ 是没有意义的，
      而且会让搜索框看起来始终有个操作在那儿等着。
    -->
    <button
      v-if="model"
      type="button"
      class="search__clear"
      aria-label="清空搜索"
      @click="clear"
    >
      <CloseIcon :size="11" :weight="2.4" />
    </button>
  </div>
</template>

<style scoped>
/*
 * 圆角 14px 而不是卡片常用的 --radius（16px）：输入框紧贴页头，
 * 圆角太大会显得比下面的卡片还「软」，读起来不像可输入的地方。
 */
.search {
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--card);
  border: 1px solid rgba(249, 185, 200, 0.45);
  border-radius: 14px;
  padding: 0 14px;
  box-shadow: var(--shadow);
}

.search__icon {
  font-size: 14px;
  /*
   * 原实现没有这两行，加上是因为：输入内容很长时（用户会把一整句菜名
   * 贴进去搜），flex 会先压缩图标，把它挤成一条竖线。`flex-shrink: 0`
   * 保住图标，`min-width: 0` 让输入框自己缩、自己滚 —— 两者配合后
   * 长内容不再顶破卡片。行为上和原来一致，只是不再变形。
   */
  flex-shrink: 0;
}

/*
 * 这里**不设 font-size**，是有意为之。
 *
 * 全局 `style.css` 给 `input` 定的是 16px，且注释写明是为了避免
 * iOS Safari 在聚焦时整页放大（< 16px 会触发 zoom）。搜索框是这一页
 * 最常点的输入框，如果在这里写 14px 把它「改小一点好看」，
 * 用户在 iPhone 上一点就会看到整页被放大。
 */
.search__input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  padding: 12px 0;
  background: transparent;
}
/*
 * 清空按钮。
 *
 * 22px 直径：它得能被拇指点中，但不能比旁边的图标更显眼 ——
 * 这是一颗「撤销」，不是主操作。
 *
 * 用 --muted 的浅灰底而不是描边：搜索框本身已经有一圈粉描边了，
 * 里面再套一个描边小圈就是两个框套在一起，看起来像没对齐。
 */
.search__clear {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--fill);
  color: var(--muted);
  transition: background 0.15s ease, color 0.15s ease;
}

.search__clear:active {
  background: var(--chip-fill);
  color: var(--text);
}
</style>

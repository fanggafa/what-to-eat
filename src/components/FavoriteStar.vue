<script setup lang="ts">
/*
 * 收藏星标（矢量）。
 *
 * 早先用的是字符 `★` / `☆`：它们由系统正文字体提供，各家字号、字重、
 * 笔画粗细差得远，收进 34px 圆里常常只是一颗偏小偏细的五角星 ——
 * 于是「没收藏」和「已收藏」的差别几乎只剩颜色深浅，改配色也救不回来，
 * 因为骨架本身太弱。这里自己画一颗，形状由我们定。
 *
 * ## 白星 → 金星（1.14.3）
 *
 * 用户原话：「收藏按钮的的星星，默认收藏是白星，点击收藏显示金色的星星」。
 * 所以这里的两态是**白色 + 金色**，不是「浅粉 + 深粉」：
 *   - 未收藏：白色实心 + 主色描边（描边负责让白星在浅底上依然有轮廓）；
 *   - 已收藏：金色实心（`currentColor`，颜色由按钮给 `--gold-ink`）。
 *
 * 上一版未收藏是 `fill="none"` 的空心星。空心的辨识度靠一圈 1.9px 的线，
 * 在 34px 圆里只剩一颗「线框」，和实心金星放在一起读起来像两个不同控件；
 * 填白之后两者形状完全一致，只差「有没有上色」，一眼就能对上。
 *
 * 两种情况用的是**同一条路径**，只差 fill / stroke，切换时不会有位移或跳动。
 */
withDefaults(defineProps<{ on?: boolean; size?: number }>(), {
  on: false,
  size: 18,
})

// 五角星：外接半径 9.4、内接半径 3.95，中心 (12, 12)，顶点朝上。
const STAR =
  'M12 2.6 14.32 8.8 20.94 9.1 15.76 13.22 17.53 19.6 12 15.95 6.47 19.6 8.24 13.22 3.06 9.1 9.68 8.8Z'
</script>

<template>
  <svg
    class="fstar"
    :class="{ 'fstar--on': on }"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    aria-hidden="true"
    focusable="false"
  >
    <path
      :d="STAR"
      :fill="on ? 'currentColor' : 'var(--card)'"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linejoin="round"
    />
  </svg>
</template>

<style scoped>
.fstar {
  display: block;
  flex-shrink: 0;
  transition: transform 0.14s ease;
}

/*
 * 已收藏时星点落在金色圆底上，加一点同色系投影把它从底上托起来。
 * 这里必须是**金色**阴影：原来那层 rgba(160,44,72,.35) 是莓红，
 * 压在蜜金底上会糊出一圈脏棕色。
 */
.fstar--on {
  filter: drop-shadow(0 1px 1px rgba(120, 86, 6, 0.35));
}
</style>

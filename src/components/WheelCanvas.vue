<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { nextRotation } from '@/utils/wheel'

const props = withDefaults(defineProps<{ items: string[]; size?: number }>(), {
  size: 300,
})

const emit = defineEmits<{
  (e: 'spin-end', item: string, index: number): void
  (e: 'center-click'): void
}>()

const canvasRef = ref<HTMLCanvasElement | null>(null)
const spinning = ref(false)
let rotation = 0
let rafId = 0

/**
 * 六色马卡龙扇区，浅糖果底 + 同族深墨字成对出现。
 * 顺序特意打散成「相邻必不同族」，12 格时正好每种颜色出现两次且互不相邻，
 * 旋转起来才不会看成一块大色块。
 */
const SECTORS: { fill: string; ink: string }[] = [
  { fill: '#f9b9c8', ink: '#8e2f46' }, // 树莓
  { fill: '#b8e6ce', ink: '#276341' }, // 薄荷
  { fill: '#ffd3b6', ink: '#8f411b' }, // 蜜桃
  { fill: '#c3e0f7', ink: '#2a5f8f' }, // 海盐
  { fill: '#ffeaa7', ink: '#82600f' }, // 柠檬
  { fill: '#dcd0f5', ink: '#5f4b93' }, // 香芋
]

const FONT_STACK = '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'

function draw(): void {
  const canvas = canvasRef.value
  if (!canvas) return
  const dpr = Math.min(window.devicePixelRatio || 1, 3)
  const size = props.size
  canvas.width = Math.round(size * dpr)
  canvas.height = Math.round(size * dpr)
  canvas.style.width = `${size}px`
  canvas.style.height = `${size}px`
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, size, size)

  const cx = size / 2
  const cy = size / 2
  const radius = size * 0.43
  const items = props.items
  const n = items.length || 1

  // 外圈柔光：一圈淡淡的树莓色，让转盘像放在糖霜托盘上
  const glow = ctx.createRadialGradient(cx, cy, radius * 0.9, cx, cy, radius + 14)
  glow.addColorStop(0, 'rgba(249,185,200,0.55)')
  glow.addColorStop(1, 'rgba(249,185,200,0)')
  ctx.beginPath()
  ctx.arc(cx, cy, radius + 14, 0, Math.PI * 2)
  ctx.fillStyle = glow
  ctx.fill()

  // 白色盘沿：转盘本体坐在一个 6px 的白环上，立体感来自这一圈
  ctx.beginPath()
  ctx.arc(cx, cy, radius + 4, 0, Math.PI * 2)
  ctx.fillStyle = '#ffffff'
  ctx.fill()

  if (!items.length) {
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.fillStyle = '#fdf1f4'
    ctx.fill()
  } else {
    const angle = (Math.PI * 2) / n
    for (let i = 0; i < n; i++) {
      const start = -Math.PI / 2 + i * angle + rotation
      const end = start + angle
      const color = SECTORS[i % SECTORS.length]
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.arc(cx, cy, radius, start, end)
      ctx.closePath()
      ctx.fillStyle = color.fill
      ctx.fill()
      // 扇区分隔用白色细线，马卡龙色块之间才有「夹心」的干净感
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'
      ctx.lineWidth = 1.5
      ctx.stroke()

      // 文字沿半径方向排布
      ctx.save()
      ctx.translate(cx, cy)
      const mid = start + angle / 2
      ctx.rotate(mid)
      ctx.textBaseline = 'middle'
      const fontSize = n <= 6 ? 15 : n <= 10 ? 13 : 11
      ctx.font = `700 ${fontSize}px ${FONT_STACK}`
      ctx.fillStyle = color.ink
      let label = items[i]
      const maxWidth = radius * 0.68
      while (ctx.measureText(label).width > maxWidth && label.length > 1) {
        label = label.slice(0, -1)
      }
      if (label !== items[i]) label = `${label}…`
      // 转到左半边的扇区，字会跟着 180° 倒过来。静止时翻转一次再左对齐，
      // 保证停下来不管指到哪个角度，菜名都是正着读的。
      // 旋转过程中不翻（否则每转半圈就闪一次），转起来本来就是一片糊，无所谓。
      if (!spinning.value && Math.cos(mid) < 0) {
        ctx.rotate(Math.PI)
        ctx.textAlign = 'left'
        ctx.fillText(label, -(radius - 14), 0)
      } else {
        ctx.textAlign = 'right'
        ctx.fillText(label, radius - 14, 0)
      }
      ctx.restore()
    }
  }

  // 中心 GO 按钮：白底 + 树莓环 + 浅粉内晕
  const btnRadius = radius * 0.2
  ctx.beginPath()
  ctx.arc(cx, cy, btnRadius + 5, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(249,185,200,0.55)'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(cx, cy, btnRadius, 0, Math.PI * 2)
  ctx.fillStyle = '#ffffff'
  ctx.fill()
  ctx.lineWidth = 3
  ctx.strokeStyle = '#c93e60'
  ctx.stroke()
  ctx.fillStyle = '#a02c48'
  ctx.font = `800 ${Math.max(12, Math.round(btnRadius * 0.62))}px ${FONT_STACK}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(spinning.value ? '…' : 'GO', cx, cy + 1)

  // 顶部指针：深莓色实心三角 + 白描边，压在浅色扇区上也看得清
  const tipY = cy - radius + 2
  const baseY = cy - radius - 18
  ctx.beginPath()
  ctx.moveTo(cx, tipY)
  ctx.lineTo(cx - 10, baseY)
  ctx.lineTo(cx + 10, baseY)
  ctx.closePath()
  ctx.fillStyle = '#a02c48'
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
}

function spin(targetIndex?: number): void {
  if (spinning.value || !props.items.length) return
  const n = props.items.length
  const index = typeof targetIndex === 'number' ? targetIndex : Math.floor(Math.random() * n)
  const turns = 5 + Math.floor(Math.random() * 3)
  // 旋转量必须相对「累计角度 rotation」算，不能相对 rotation % 2π ——
  // 取模会抹掉已转的圈数，终点可能小于起点，第三转就倒着转回去。
  const finalRotation = nextRotation(rotation, index, n, turns)
  const duration = 2800 + Math.random() * 500
  const startRotation = rotation
  const startTime = performance.now()
  spinning.value = true

  const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3)

  const tick = (now: number) => {
    const t = Math.min((now - startTime) / duration, 1)
    rotation = startRotation + (finalRotation - startRotation) * easeOutCubic(t)
    draw()
    if (t < 1) {
      rafId = requestAnimationFrame(tick)
    } else {
      rotation = finalRotation
      spinning.value = false
      draw()
      emit('spin-end', props.items[index], index)
    }
  }
  rafId = requestAnimationFrame(tick)
}

function handleClick(): void {
  if (spinning.value) return
  emit('center-click')
}

onMounted(() => {
  draw()
  window.addEventListener('resize', draw)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', draw)
  cancelAnimationFrame(rafId)
})

watch(
  () => [props.items.join('|'), props.size],
  () => {
    if (!spinning.value) draw()
  },
)

/*
 * 对外暴露的角度接口（1.16.0，C2）。
 *
 * 为什么需要读写角度：转盘页在离开（去 /list）再回来时会被重新挂载，
 * `rotation` 是这个组件里的一个普通变量，跟着一起没了。于是回来看到的是
 * 一只**停在 0 度**的盘，而结果卡上写着上次抽到的那道菜 —— 盘面和卡片
 * 说的不是同一件事。
 *
 * 所以转盘页在离开前把角度带走、回来时再塞回来。这里只提供两个最小的
 * 动作（读一次、写一次），不把 `rotation` 做成 prop —— prop 是「父级
 * 驱动孩子」的语义，而转动过程中的每一帧角度是孩子自己的事，
 * 做成 prop 每帧都要往上传一次，纯属噪音。
 */
defineExpose({
  spin,
  spinning,
  getRotation: (): number => rotation,
  setRotation: (value: number): void => {
    rotation = value
    draw()
  },
})
</script>

<template>
  <div class="wheel" :style="{ width: `${size}px`, height: `${size}px` }">
    <canvas ref="canvasRef" class="wheel__canvas" @click="handleClick" />
  </div>
</template>

<style scoped>
.wheel {
  position: relative;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
}

.wheel__canvas {
  display: block;
  cursor: pointer;
  touch-action: manipulation;
}
</style>

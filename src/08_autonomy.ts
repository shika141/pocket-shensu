// 023｜自主行動狀態機。所有動作只存在 UI state，不寫入 GameState 或雲端存檔。
import type { Activity, Mood, Outfit, Room } from './01_gameData'

export type CharacterPose = 'stand' | 'idle' | 'walk' | 'sit' | 'hug' | 'sleep'
export interface AutonomyState { pose: CharacterPose; x: number; targetX: number; bottom: number }
export interface AutonomyContext {
  room: Room
  outfit: Outfit
  activity: Activity
  mood: Mood
  energy: number
  sharkPlush: boolean
  mobile: boolean
  localHour: number
}

interface ViewportLayout {
  anchor: number
  waypoints: number[]
  walkableBand: [number, number]
  forbidden: { label: string; range: [number, number] }[]
  furniture: Record<string, number>
  floor: number
  furnitureBottom: Record<string, number>
}
interface RoomLayout { desktop: ViewportLayout; mobile: ViewportLayout }

/**
 * 坐標以場景左側為 0、右側為 100；x 是人物腳底中心，bottom 是人物腳底離畫面底端的百分比。
 * waypoints 限制在地面可行走帶內；禁入區用角色半寬再內縮，避免大尺寸人物擦過家具。
 */
export const ROOM_LAYOUTS: Record<Room, RoomLayout> = {
  living: {
    desktop: { anchor: 66, waypoints: [63, 69, 75], walkableBand: [61, 78], forbidden: [{ label: '沙發', range: [0, 50] }, { label: '茶几', range: [42, 60] }], furniture: { sofa: 39, coffeeTable: 54 }, floor: 4, furnitureBottom: { sofa: 12 } },
    mobile: { anchor: 72, waypoints: [68, 74, 80], walkableBand: [66, 82], forbidden: [{ label: '沙發', range: [0, 55] }, { label: '茶几', range: [45, 64] }], furniture: { sofa: 38, coffeeTable: 54 }, floor: 3.5, furnitureBottom: { sofa: 13 } },
  },
  bedroom: {
    desktop: { anchor: 69, waypoints: [65, 71, 77], walkableBand: [63, 80], forbidden: [{ label: '床', range: [0, 57] }, { label: '床頭櫃', range: [57, 63] }], furniture: { bed: 43, bedside: 76 }, floor: 4, furnitureBottom: { bed: 24 } },
    mobile: { anchor: 72, waypoints: [68, 74, 80], walkableBand: [66, 82], forbidden: [{ label: '床', range: [0, 58] }, { label: '床頭櫃', range: [58, 65] }], furniture: { bed: 46, bedside: 77 }, floor: 3.5, furnitureBottom: { bed: 25 } },
  },
  kitchen: {
    desktop: { anchor: 76, waypoints: [74, 79, 84], walkableBand: [73, 86], forbidden: [{ label: '中島', range: [20, 68] }, { label: '流理台', range: [68, 72] }], furniture: { island: 45, counter: 78 }, floor: 4, furnitureBottom: { island: 8 } },
    mobile: { anchor: 74, waypoints: [70, 76, 82], walkableBand: [68, 84], forbidden: [{ label: '中島', range: [18, 65] }, { label: '流理台', range: [65, 69] }], furniture: { island: 42, counter: 77 }, floor: 3.5, furnitureBottom: { island: 8 } },
  },
  pool: {
    desktop: { anchor: 70, waypoints: [66, 72, 78], walkableBand: [64, 80], forbidden: [{ label: '泳池水道', range: [0, 57] }, { label: '休息長椅', range: [80, 100] }], furniture: { poolLanes: 25, bench: 84 }, floor: 4, furnitureBottom: { bench: 12 } },
    mobile: { anchor: 72, waypoints: [68, 74, 80], walkableBand: [66, 82], forbidden: [{ label: '泳池水道', range: [0, 58] }, { label: '休息長椅', range: [82, 100] }], furniture: { poolLanes: 25, bench: 85 }, floor: 3.5, furnitureBottom: { bench: 12 } },
  },
}

/** 服裝站姿與姿勢覆蓋分開列出；缺少單人姿勢時一律沿用同服裝站姿。 */
export const OUTFIT_STAND_ASSETS: Record<Outfit, string> = {
  casual: '/assets/character/shensu-casual-013.png',
  home: '/assets/character/shensu-home-013.png',
  training: '/assets/character/shensu-training-013.png',
  swim: '/assets/character/shensu-swim-013.png',
  sleep: '/assets/character/shensu-home-013.png',
  shark: '/assets/character/shensu-shark-013.png',
}
const OUTFIT_POSE_ASSETS: Partial<Record<CharacterPose, Partial<Record<Outfit, string>>>> = {
  sit: { shark: '/assets/character/shensu-shark-010.png' },
  hug: { home: '/assets/character/shensu-home-010.png', shark: '/assets/character/shensu-shark-013.png' },
  sleep: { sleep: '/assets/character/shensu-sleep-010.png' },
}
const CSS_ONLY_POSES: CharacterPose[] = ['idle', 'walk']

export function initialAutonomy(room: Room, mobile: boolean, activity?: Activity): AutonomyState {
  const layout = ROOM_LAYOUTS[room][mobile ? 'mobile' : 'desktop']
  if (activity === '睡眠' && room === 'bedroom') {
    const x = furniturePoint(room, mobile, 'bed') ?? layout.anchor
    return { pose: 'sleep', x, targetX: x, bottom: layout.furnitureBottom.bed ?? layout.floor }
  }
  return { pose: 'stand', x: layout.anchor, targetX: layout.anchor, bottom: layout.floor }
}

export function nextAutonomy(current: AutonomyState, context: AutonomyContext, random = Math.random): AutonomyState {
  const layout = ROOM_LAYOUTS[context.room][context.mobile ? 'mobile' : 'desktop']
  const floor = layout.floor

  // 日程中的睡眠移至臥室床上；已進入睡眠時保持安靜，不重覆抽取動作。
  if (context.activity === '睡眠' && context.room === 'bedroom') {
    if (current.pose === 'sleep') return current
    const x = furniturePoint(context.room, context.mobile, 'bed') ?? layout.anchor
    return { pose: 'sleep', x, targetX: x, bottom: layout.furnitureBottom.bed ?? floor }
  }

  // 疲累時減少移動；只有有對應圖片的服裝才使用坐姿。
  if (context.energy < 24 || context.mood === '疲倦') {
    if (context.room === 'living' && context.outfit === 'shark' && random() < 0.42) {
      const x = furniturePoint(context.room, context.mobile, 'sofa') ?? current.x
      return { pose: 'sit', x, targetX: x, bottom: layout.furnitureBottom.sofa ?? floor }
    }
    return { pose: 'idle', x: clampToBand(current.x, layout.walkableBand), targetX: clampToBand(current.x, layout.walkableBand), bottom: floor }
  }

  if (context.sharkPlush && (context.outfit === 'shark' || context.outfit === 'home')) {
    const chance = context.mood === '低落' ? 0.38 : context.mood === '想撒嬌' ? 0.22 : 0.07
    if (random() < chance) return { pose: 'hug', x: clampToBand(current.x, layout.walkableBand), targetX: clampToBand(current.x, layout.walkableBand), bottom: floor }
  }

  const [walkMin, walkMax] = layout.walkableBand
  const safeCurrent = clampToBand(current.pose === 'walk' ? current.targetX : current.x, layout.walkableBand)
  const destinations = layout.waypoints.filter((point) => point >= walkMin && point <= walkMax && Math.abs(point - safeCurrent) >= 5 && !crossesForbidden(layout, safeCurrent, point, 3))
  if (destinations.length && random() < walkingChance(context)) {
    const targetX = destinations[Math.floor(random() * destinations.length)]
    return { pose: 'walk', x: safeCurrent, targetX, bottom: floor }
  }

  // Idle is a calm gaze / tiny breath CSS loop using the same outfit's stand asset.
  return { pose: random() < 0.68 ? 'idle' : 'stand', x: safeCurrent, targetX: safeCurrent, bottom: floor }
}

export function visiblePose(pose: CharacterPose, outfit: Outfit): CharacterPose {
  if (CSS_ONLY_POSES.includes(pose)) return pose
  return OUTFIT_POSE_ASSETS[pose]?.[outfit] ? pose : 'stand'
}

export function characterAssetFor(outfit: Outfit, pose: CharacterPose): string {
  return OUTFIT_POSE_ASSETS[pose]?.[outfit] ?? OUTFIT_STAND_ASSETS[outfit]
}

export function autonomyDelay(context: AutonomyContext, pose: CharacterPose, random = Math.random): number {
  if (pose === 'walk') return 2_600
  if (pose === 'hug' || pose === 'sit') return 8_000 + random() * 4_000
  if (pose === 'sleep') return 60_000
  const nighttime = context.localHour >= 22 || context.localHour < 6
  const base = nighttime ? 28_000 : context.activity === '晨訓' || context.activity === '下午訓練' ? 20_000 : 22_000
  const fatiguePause = context.energy < 45 || context.mood === '低落' ? 8_000 : 0
  return base + fatiguePause + random() * 18_000
}

export function walkingChance(context: AutonomyContext): number {
  if (context.activity === '睡眠' || context.localHour >= 22 || context.localHour < 6) return 0.03
  if (context.energy < 35 || context.mood === '疲倦') return 0.08
  if (context.mood === '煩躁' || context.mood === '低落') return 0.14
  if (context.room === 'pool' && (context.activity === '晨訓' || context.activity === '下午訓練')) return 0.3
  if (context.activity === '早餐' || context.activity === '午餐' || context.activity === '晚餐') return 0.1
  return 0.22
}

export function furniturePoint(room: Room, mobile: boolean, key: string): number | undefined {
  return ROOM_LAYOUTS[room][mobile ? 'mobile' : 'desktop'].furniture[key]
}

export function clampToBand(x: number, [min, max]: [number, number]): number {
  return Math.max(min, Math.min(max, x))
}

function crossesForbidden(layout: ViewportLayout, from: number, to: number, margin: number): boolean {
  const low = Math.min(from, to)
  const high = Math.max(from, to)
  return layout.forbidden.some(({ range: [start, end] }) => high > start - margin && low < end + margin)
}

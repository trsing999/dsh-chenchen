/**
 * 窗外的「早 / 午 / 晚 / 夜」按真实日出日落算，不写死钟点。
 *
 * 为什么改：原来写死 16 点就算「晚」，可长沙 12 月日落是 17:31——
 * 她 16:10 就说「太阳落到山背后」，跟窗外的太阳对不上。
 * 现在锚在当天真实日出日落：没拿到天文数据时退回保守钟点，绝不瞎编。
 *
 * 分四段（都以本地分钟表示）：
 *   夜   0:00 → 日出
 *   早   日出 → 10:00（或日出后 2 小时，取晚的那个，保证有天亮的一段）
 *   午   早结束 → 日落前 1 小时
 *   晚   日落前 1 小时 → 日落后 1 小时
 *   夜   日落后 1 小时 → 24:00
 */

/** 'HH:MM' → 本地分钟；坏数据返回 null。 */
export function minutesOf(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/u.exec(String(hhmm || '').trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h < 0 || h > 23 || min < 0 || min > 59) return null
  return h * 60 + min
}

/** 从天气缓存里取出日出/日落分钟。缓存给的是 ISO 本地串，如 2026-12-05T17:31。 */
export function dayBounds(weather) {
  const toMin = (v) => {
    if (typeof v !== 'string') return null
    // ISO 本地串取 T 后面的 HH:MM；也容忍纯 'HH:MM'。
    const part = v.includes('T') ? v.slice(11, 16) : v
    return minutesOf(part)
  }
  const sunrise = toMin(weather && weather.sunrise)
  const sunset = toMin(weather && weather.sunset)
  if (sunrise == null || sunset == null || sunset <= sunrise) return null
  return { sunrise, sunset }
}

/** 兜底钟点：只在没有真实天文数据时用。 */
function fallbackBand(hour) {
  if (hour < 5) return '夜'
  if (hour < 10) return '早'
  if (hour < 17) return '午'
  if (hour < 19) return '晚'
  return '夜'
}

/**
 * 给定时刻与当天日出日落，返回时段。
 * @param {Date|number} at 时刻
 * @param {{sunrise:number,sunset:number}|null} bounds 真实日出日落（分钟）
 * @returns {'早'|'午'|'晚'|'夜'}
 */
export function bandAt(at, bounds) {
  const d = at instanceof Date ? at : new Date(at)
  const mins = d.getHours() * 60 + d.getMinutes()
  if (!bounds || !Number.isFinite(bounds.sunrise) || !Number.isFinite(bounds.sunset)) {
    return fallbackBand(d.getHours())
  }
  const { sunrise, sunset } = bounds
  // 早：日出到 10:00，但不早于日出后 2 小时，也不晚于日出后 4 小时。
  const morningEnd = Math.min(Math.max(sunrise + 120, 600), sunrise + 240)
  // 晚：日落前一小时到日落后一小时。
  const eveningStart = sunset - 60
  const eveningEnd = sunset + 60
  if (mins < sunrise) return '夜'
  if (mins < morningEnd) return '早'
  if (mins < eveningStart) return '午'
  if (mins < eveningEnd) return '晚'
  return '夜'
}

/** 下一次时段切换的时刻（本地 Date），用于定时器排下一次。 */
export function nextBandAt(at, bounds) {
  if (!bounds) return null // 没天文数据时靠固定 tick 兜着
  const d = at instanceof Date ? new Date(at) : new Date(at)
  const { sunrise, sunset } = bounds
  const morningEnd = Math.min(Math.max(sunrise + 120, 600), sunrise + 240)
  const eveningStart = sunset - 60
  const eveningEnd = sunset + 60
  const points = [sunrise, morningEnd, eveningStart, eveningEnd]
    .filter((m) => m >= 0 && m < 1440)
    .map((m) => {
      const x = new Date(d)
      x.setHours(0, 0, 0, 0)
      x.setMinutes(m)
      return x
    })
    .filter((x) => x.getTime() > d.getTime())
  return points.length ? points[0] : null
}

export const __test__ = { minutesOf, dayBounds, bandAt, nextBandAt, fallbackBand }

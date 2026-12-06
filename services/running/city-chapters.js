/**
 * 城市足迹：把完赛记录归并成「城市章节」。
 *
 * 章节编号按「首次抵达该城市」的先后顺序生成，同城重复参赛沿用同一编号。
 * 纯函数，不访问数据库。
 */

function recordDate(record) {
  const value = record && (record.raceDate || record.race_date)
  return typeof value === 'string' ? value : ''
}

function distanceOf(record) {
  const raw = record && (record.distanceKm !== undefined ? record.distanceKm : record.distance_km)
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : 0
}

/**
 * @param {Array} records 完赛记录（city / raceDate / distanceKm / id）
 * @returns {Array<{city,chapter,chapterIndex,firstDate,runCount,distanceKm,records}>}
 */
export function buildCityChapters(records) {
  const groups = new Map()
  const list = (records || []).filter((record) => record && String(record.city || '').trim())

  list.forEach((record) => {
    const city = String(record.city).trim()
    if (!groups.has(city)) {
      groups.set(city, {
        city,
        chapterIndex: -1,
        chapter: '',
        year: '',
        firstDate: recordDate(record),
        runCount: 0,
        distanceKm: 0,
        distanceText: '0',
        records: []
      })
    }
    const group = groups.get(city)
    const date = recordDate(record)
    if (date && (!group.firstDate || date < group.firstDate)) {
      group.firstDate = date
    }
    group.runCount += 1
    group.distanceKm += distanceOf(record)
    group.records.push(record)
  })

  const chapters = Array.from(groups.values())
  chapters.sort((a, b) => {
    if (a.firstDate && b.firstDate) {
      return a.firstDate.localeCompare(b.firstDate) || a.city.localeCompare(b.city)
    }
    if (a.firstDate) {
      return -1
    }
    if (b.firstDate) {
      return 1
    }
    return a.city.localeCompare(b.city)
  })

  chapters.forEach((chapter, index) => {
    chapter.chapterIndex = index
    chapter.chapter = String(index + 1).padStart(2, '0')
    chapter.year = chapter.firstDate ? chapter.firstDate.slice(0, 4) : ''
    chapter.distanceText = String(Math.round(chapter.distanceKm * 10) / 10)
    chapter.records.sort((a, b) => {
      const left = recordDate(a)
      const right = recordDate(b)
      if (left && right) {
        return right.localeCompare(left)
      }
      return 0
    })
  })

  return chapters
}

/** 某场完赛记录所属城市的章节编号（找不到时返回空）。 */
export function chapterOfRecord(records, record) {
  if (!record || !record.city) {
    return { chapter: '', chapterIndex: -1 }
  }
  const chapters = buildCityChapters(records)
  const found = chapters.find((item) => item.city === String(record.city).trim())
  return found ? { chapter: found.chapter, chapterIndex: found.chapterIndex } : { chapter: '', chapterIndex: -1 }
}

export default { buildCityChapters, chapterOfRecord }

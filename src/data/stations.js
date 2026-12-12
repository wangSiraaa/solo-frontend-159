/**
 * Built-in station table shared by the page and the tests.
 *
 * Offsets include halves and quarters of an hour, and both signs, to exercise
 * the offset arithmetic. `test` is a plain UTC station handy for spot checks.
 */

export const DEFAULT_STATION_SPECS = Object.freeze([
  { id: 'pico', name: '皮科山台', region: '亚速尔', offset: '-01:00' },
  { id: 'teide', name: '泰德峰台', region: '加那利', offset: '+00:00' },
  { id: 'mcdonald', name: '麦克唐纳台', region: '得克萨斯', offset: '-06:00' },
  { id: 'paranal', name: '帕瑞纳台', region: '智利', offset: '-04:00' },
  { id: 'siding', name: '赛丁泉台', region: '澳大利亚', offset: '+10:00' },
  { id: 'mauna', name: '莫纳克亚台', region: '夏威夷', offset: '-10:00' },
  { id: 'hanle', name: '汉勒台', region: '拉达克', offset: '+05:30' },
  { id: 'kathmandu', name: '加德满都台', region: '尼泊尔', offset: '+05:45' },
  { id: 'st_helena', name: '圣赫勒拿台', region: '南大西洋', offset: '-00:30' },
  { id: 'chatham', name: '查塔姆台', region: '新西兰', offset: '+12:45' },
  { id: 'test', name: '测试台', region: 'UTC', offset: '+00:00' },
  { id: 'utc_plus_45', name: '正三刻台', region: '演练', offset: '+00:45' },
  { id: 'utc_minus_30', name: '负半点台', region: '演练', offset: '-00:30' },
]);

export const DEFAULT_APPEARANCE = {
  hair: 'crop',
  hair_color: 'ink',
  skin: 'warm',
  face: 'oval',
  eyes: 'bright',
  iris: 'ink',
  brows: 'plain',
  mouth: 'smile',
  makeup: 'none',
  top: 'tee',
  outfit: 'pine',
  bottom: 'trousers',
  bottom_color: 'navy',
  shoes: 'sneakers',
  shoe_color: 'cocoa',
  headwear: 'none',
  facewear: 'none',
  accessory: 'none',
  background: 'honey',
}

export const CHARACTER_FIELDS = {
  hair: {
    label: '髮型',
    options: [
      { id: 'crop', label: '俐落短髮' },
      { id: 'swept', label: '側分' },
      { id: 'waves', label: '長波浪' },
      { id: 'tied', label: '丸子頭' },
      { id: 'bob', label: '鮑伯短髮' },
      { id: 'fringe', label: '齊瀏海' },
      { id: 'curl', label: '蓬鬆捲髮' },
      { id: 'pony', label: '高馬尾' },
      { id: 'bun', label: '雙丸子' },
      { id: 'braid', label: '側辮' },
      { id: 'spiky', label: '刺蝟短髮' },
      { id: 'long', label: '長直髮' },
    ],
  },
  hair_color: {
    label: '髮色',
    options: [
      { id: 'ink', label: '墨黑', color: '#30252f' },
      { id: 'coffee', label: '咖啡', color: '#543729' },
      { id: 'amber', label: '赤茶', color: '#91462e' },
      { id: 'sand', label: '奶茶金', color: '#ad7640' },
      { id: 'silver', label: '銀灰', color: '#757487' },
      { id: 'violet', label: '霧紫', color: '#72518c' },
      { id: 'rose', label: '玫紅', color: '#a8456d' },
      { id: 'teal', label: '墨綠', color: '#246e65' },
      { id: 'navy', label: '藍黑', color: '#364579' },
      { id: 'cream', label: '淺金', color: '#d4a558' },
    ],
  },
  skin: {
    label: '膚色',
    options: [
      { id: 'porcelain', label: '瓷白', color: '#f5dac9' },
      { id: 'light', label: '淺膚', color: '#f5cfb0' },
      { id: 'warm', label: '暖膚', color: '#dfad86' },
      { id: 'golden', label: '蜜金', color: '#cb9268' },
      { id: 'tan', label: '小麥', color: '#ad6e4f' },
      { id: 'copper', label: '銅棕', color: '#985537' },
      { id: 'deep', label: '深棕', color: '#78452f' },
      { id: 'rich', label: '深栗', color: '#59362d' },
    ],
  },
  face: {
    label: '臉型',
    options: [
      { id: 'oval', label: '橢圓臉' },
      { id: 'round', label: '圓臉' },
      { id: 'heart', label: '心形臉' },
      { id: 'square', label: '方臉' },
      { id: 'long', label: '長臉' },
    ],
  },
  eyes: {
    label: '眼型',
    options: [
      { id: 'bright', label: '圓眼' },
      { id: 'soft', label: '柔和' },
      { id: 'wide', label: '大眼' },
      { id: 'sleepy', label: '半睜' },
      { id: 'wink', label: '眨眼' },
      { id: 'smile', label: '笑眼' },
      { id: 'sharp', label: '俐落' },
    ],
  },
  iris: {
    label: '瞳色',
    options: [
      { id: 'ink', label: '深黑', color: '#302531' },
      { id: 'brown', label: '暖棕', color: '#6b4234' },
      { id: 'green', label: '苔綠', color: '#41664f' },
      { id: 'blue', label: '湖藍', color: '#365d91' },
      { id: 'amber', label: '琥珀', color: '#9a6525' },
      { id: 'violet', label: '紫晶', color: '#77517b' },
    ],
  },
  brows: {
    label: '眉型',
    options: [
      { id: 'plain', label: '自然眉' },
      { id: 'arch', label: '彎眉' },
      { id: 'bold', label: '濃眉' },
      { id: 'straight', label: '平眉' },
      { id: 'soft', label: '淺眉' },
    ],
  },
  mouth: {
    label: '嘴型',
    options: [
      { id: 'smile', label: '微笑' },
      { id: 'neutral', label: '自然' },
      { id: 'grin', label: '開心' },
      { id: 'pout', label: '嘟嘴' },
      { id: 'surprise', label: '驚訝' },
      { id: 'cat', label: '貓嘴' },
    ],
  },
  makeup: {
    label: '妝容',
    options: [
      { id: 'none', label: '無' },
      { id: 'blush', label: '桃色腮紅' },
      { id: 'freckles', label: '雀斑' },
      { id: 'star', label: '星星彩繪' },
      { id: 'heart', label: '愛心彩繪' },
      { id: 'rose', label: '暖粉妝' },
    ],
  },
  top: {
    label: '上衣',
    options: [
      { id: 'tee', label: '棉質上衣' },
      { id: 'hoodie', label: '連帽衫' },
      { id: 'cardigan', label: '針織外套' },
      { id: 'jacket', label: '短夾克' },
      { id: 'blazer', label: '西裝外套' },
      { id: 'shirt', label: '襯衫' },
      { id: 'overalls', label: '吊帶上衣' },
      { id: 'sweater', label: '條紋毛衣' },
      { id: 'vest', label: '背心' },
      { id: 'tunic', label: '長版罩衫' },
    ],
  },
  outfit: {
    label: '上衣色',
    options: [
      { id: 'clay', label: '陶土橘', color: '#aa513c' },
      { id: 'pine', label: '松林綠', color: '#386e5c' },
      { id: 'indigo', label: '靛藍', color: '#445c92' },
      { id: 'plum', label: '莓紫', color: '#874976' },
      { id: 'cream', label: '米白', color: '#e5d7ae' },
      { id: 'berry', label: '莓紅', color: '#a74056' },
      { id: 'ocean', label: '海藍', color: '#28789a' },
      { id: 'ash', label: '炭灰', color: '#43434f' },
      { id: 'gold', label: '麥黃', color: '#cc9738' },
      { id: 'mint', label: '薄荷', color: '#68a995' },
      { id: 'petal', label: '花粉', color: '#d18c9e' },
      { id: 'denim', label: '丹寧', color: '#49637c' },
    ],
  },
  bottom: {
    label: '下身',
    options: [
      { id: 'trousers', label: '長褲' },
      { id: 'jeans', label: '牛仔褲' },
      { id: 'shorts', label: '短褲' },
      { id: 'skirt', label: 'A 字裙' },
      { id: 'pleated', label: '百褶裙' },
      { id: 'cargo', label: '工裝褲' },
      { id: 'flared', label: '喇叭褲' },
    ],
  },
  bottom_color: {
    label: '下身色',
    options: [
      { id: 'navy', label: '深藍', color: '#384664' },
      { id: 'denim', label: '丹寧藍', color: '#597b9b' },
      { id: 'khaki', label: '卡其', color: '#ac8b56' },
      { id: 'dark', label: '炭黑', color: '#373642' },
      { id: 'cream', label: '奶油白', color: '#dbccaf' },
      { id: 'clay', label: '紅磚', color: '#9b4d41' },
      { id: 'plum', label: '煙紫', color: '#755676' },
      { id: 'moss', label: '苔綠', color: '#5c7054' },
    ],
  },
  shoes: {
    label: '鞋款',
    options: [
      { id: 'sneakers', label: '帆布鞋' },
      { id: 'boots', label: '短靴' },
      { id: 'loafers', label: '樂福鞋' },
      { id: 'sandals', label: '涼鞋' },
      { id: 'high', label: '高筒鞋' },
      { id: 'mary', label: '瑪莉珍鞋' },
    ],
  },
  shoe_color: {
    label: '鞋色',
    options: [
      { id: 'cocoa', label: '深可可', color: '#43303a' },
      { id: 'cream', label: '奶白', color: '#f0e4c9' },
      { id: 'rust', label: '鐵鏽紅', color: '#a54f43' },
      { id: 'black', label: '墨黑', color: '#302e36' },
      { id: 'blue', label: '藍灰', color: '#435e87' },
      { id: 'olive', label: '橄欖綠', color: '#5b6b4b' },
    ],
  },
  headwear: {
    label: '帽飾',
    options: [
      { id: 'none', label: '無' },
      { id: 'beret', label: '貝雷帽' },
      { id: 'beanie', label: '毛帽' },
      { id: 'cap', label: '棒球帽' },
      { id: 'ribbon', label: '蝴蝶結' },
      { id: 'flower', label: '花朵髮夾' },
      { id: 'crown', label: '小冠冕' },
      { id: 'bucket', label: '漁夫帽' },
    ],
  },
  facewear: {
    label: '眼鏡與面飾',
    options: [
      { id: 'none', label: '無' },
      { id: 'round', label: '圓框眼鏡' },
      { id: 'square', label: '方框眼鏡' },
      { id: 'sun', label: '墨鏡' },
      { id: 'monocle', label: '單片眼鏡' },
      { id: 'mask', label: '布口罩' },
    ],
  },
  accessory: {
    label: '隨身配件',
    options: [
      { id: 'none', label: '無' },
      { id: 'pin', label: '胸針' },
      { id: 'scarf', label: '圍巾' },
      { id: 'bowtie', label: '領結' },
      { id: 'tie', label: '領帶' },
      { id: 'pendant', label: '墜飾' },
      { id: 'earring', label: '耳飾' },
      { id: 'satchel', label: '斜肩包' },
      { id: 'backpack', label: '小背包' },
      { id: 'badge', label: '名牌' },
      { id: 'glasses', label: '經典眼鏡' },
    ],
  },
  background: {
    label: '背景色',
    options: [
      { id: 'honey', label: '蜂蜜奶油', color: '#f1deb3' },
      { id: 'sage', label: '晨間鼠尾草', color: '#dbe6cb' },
      { id: 'sky', label: '薄霧天空', color: '#d4e6ed' },
      { id: 'rose', label: '薔薇粉', color: '#efd6dc' },
      { id: 'lilac', label: '淡紫暮光', color: '#e8dff1' },
      { id: 'warm', label: '暖陶', color: '#edd5c2' },
    ],
  },
}

export const CHARACTER_GROUPS = [
  { id: 'face', label: '五官', fields: ['face', 'skin', 'eyes', 'iris', 'brows', 'mouth', 'makeup'] },
  { id: 'hair', label: '髮型', fields: ['hair', 'hair_color'] },
  { id: 'clothes', label: '服裝', fields: ['top', 'outfit', 'bottom', 'bottom_color'] },
  { id: 'shoes', label: '鞋子', fields: ['shoes', 'shoe_color'] },
  { id: 'accessories', label: '配件', fields: ['headwear', 'facewear', 'accessory', 'background'] },
]

export const LOOK_PRESETS = [
  { label: '校園日常', appearance: { hair: 'bob', top: 'cardigan', outfit: 'cream', bottom: 'pleated', shoes: 'loafers', accessory: 'satchel' } },
  { label: '戶外探險', appearance: { hair: 'pony', top: 'jacket', outfit: 'pine', bottom: 'cargo', bottom_color: 'khaki', shoes: 'boots', headwear: 'bucket', accessory: 'backpack', background: 'sage' } },
  { label: '展場正裝', appearance: { hair: 'swept', top: 'blazer', outfit: 'indigo', shoes: 'mary', facewear: 'round', accessory: 'bowtie', background: 'sky' } },
]

export function normalizeAppearance(appearance) {
  const result = { ...DEFAULT_APPEARANCE }
  for (const [field, { options }] of Object.entries(CHARACTER_FIELDS)) {
    const value = appearance?.[field]
    if (options.some(({ id }) => id === value)) result[field] = value
  }
  return result
}

export function appearanceColors(appearance) {
  return Object.fromEntries(
    ['skin', 'hair_color', 'iris', 'outfit', 'bottom_color', 'shoe_color', 'background'].map((field) => [
      `--avatar-${field.replace('_', '-')}`,
      CHARACTER_FIELDS[field].options.find(({ id }) => id === appearance[field]).color,
    ]),
  )
}

export const COAT_COLORS = {
  indigo: { label: '靛藍', delta: [0, 0, 0] },
  moss: { label: '苔綠', delta: [-5, 12, -18] },
  plum: { label: '梅紫', delta: [12, -4, 9] },
}

export const HAIR_COLORS = {
  auburn: { label: '赤茶', delta: [0, 0, 0] },
  cocoa: { label: '可可', delta: [-10, -4, -2] },
}

export const CLASSIC_ANIMATION = { style: 'classic', hat: false, glasses: false, coat: 'indigo', hair: 'auburn' }
export const ACADEMY_ANIMATION = { ...CLASSIC_ANIMATION, style: 'academy', hat: true, glasses: true }

export function animationAppearance(input) {
  if (input?.style !== 'academy') return CLASSIC_ANIMATION
  return {
    style: 'academy',
    hat: input.hat === true,
    glasses: input.glasses === true,
    coat: Object.hasOwn(COAT_COLORS, input.coat) ? input.coat : 'indigo',
    hair: Object.hasOwn(HAIR_COLORS, input.hair) ? input.hair : 'auburn',
  }
}

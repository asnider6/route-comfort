/** Small text helpers shared by the view model and the chart geometry. Pure. */

export const sentenceCase = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

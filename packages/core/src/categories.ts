/**
 * Expense categories, the same tree Splitwise uses. Ids are stable (stored in
 * expenses.category); labels are looked up by the apps' translations, with
 * `label` as the English fallback.
 */
export interface Category {
  id: string;
  group: CategoryGroup;
  label: string;
  emoji: string;
}

export type CategoryGroup = 'entertainment' | 'food' | 'home' | 'life' | 'transport' | 'utilities' | 'other';

export const CATEGORY_GROUPS: { id: CategoryGroup; label: string }[] = [
  { id: 'entertainment', label: 'Entertainment' },
  { id: 'food', label: 'Food and drink' },
  { id: 'home', label: 'Home' },
  { id: 'life', label: 'Life' },
  { id: 'transport', label: 'Transportation' },
  { id: 'utilities', label: 'Utilities' },
  { id: 'other', label: 'Uncategorized' },
];

export const CATEGORIES: Category[] = [
  { id: 'games', group: 'entertainment', label: 'Games', emoji: '🎮' },
  { id: 'movies', group: 'entertainment', label: 'Movies', emoji: '🎬' },
  { id: 'music', group: 'entertainment', label: 'Music', emoji: '🎵' },
  { id: 'sports', group: 'entertainment', label: 'Sports', emoji: '⚽' },
  { id: 'entertainment', group: 'entertainment', label: 'Entertainment - Other', emoji: '🎟️' },
  { id: 'dining', group: 'food', label: 'Dining out', emoji: '🍽️' },
  { id: 'groceries', group: 'food', label: 'Groceries', emoji: '🛒' },
  { id: 'liquor', group: 'food', label: 'Liquor', emoji: '🍷' },
  { id: 'food', group: 'food', label: 'Food and drink - Other', emoji: '🥡' },
  { id: 'electronics', group: 'home', label: 'Electronics', emoji: '💻' },
  { id: 'furniture', group: 'home', label: 'Furniture', emoji: '🛋️' },
  { id: 'household', group: 'home', label: 'Household supplies', emoji: '🧻' },
  { id: 'maintenance', group: 'home', label: 'Maintenance', emoji: '🔧' },
  { id: 'mortgage', group: 'home', label: 'Mortgage', emoji: '🏦' },
  { id: 'pets', group: 'home', label: 'Pets', emoji: '🐾' },
  { id: 'rent', group: 'home', label: 'Rent', emoji: '🏠' },
  { id: 'services', group: 'home', label: 'Services', emoji: '🧹' },
  { id: 'home', group: 'home', label: 'Home - Other', emoji: '🏡' },
  { id: 'childcare', group: 'life', label: 'Childcare', emoji: '🧸' },
  { id: 'clothing', group: 'life', label: 'Clothing', emoji: '👕' },
  { id: 'education', group: 'life', label: 'Education', emoji: '🎓' },
  { id: 'gifts', group: 'life', label: 'Gifts', emoji: '🎁' },
  { id: 'insurance', group: 'life', label: 'Insurance', emoji: '🛡️' },
  { id: 'medical', group: 'life', label: 'Medical expenses', emoji: '🩺' },
  { id: 'taxes', group: 'life', label: 'Taxes', emoji: '🧾' },
  { id: 'life', group: 'life', label: 'Life - Other', emoji: '✨' },
  { id: 'bicycle', group: 'transport', label: 'Bicycle', emoji: '🚲' },
  { id: 'bus_train', group: 'transport', label: 'Bus/train', emoji: '🚆' },
  { id: 'car', group: 'transport', label: 'Car', emoji: '🚗' },
  { id: 'fuel', group: 'transport', label: 'Gas/fuel', emoji: '⛽' },
  { id: 'hotel', group: 'transport', label: 'Hotel', emoji: '🏨' },
  { id: 'parking', group: 'transport', label: 'Parking', emoji: '🅿️' },
  { id: 'plane', group: 'transport', label: 'Plane', emoji: '✈️' },
  { id: 'taxi', group: 'transport', label: 'Taxi', emoji: '🚕' },
  { id: 'transport', group: 'transport', label: 'Transportation - Other', emoji: '🧭' },
  { id: 'cleaning', group: 'utilities', label: 'Cleaning', emoji: '🧽' },
  { id: 'electricity', group: 'utilities', label: 'Electricity', emoji: '💡' },
  { id: 'heat', group: 'utilities', label: 'Heat/gas', emoji: '🔥' },
  { id: 'trash', group: 'utilities', label: 'Trash', emoji: '🗑️' },
  { id: 'internet', group: 'utilities', label: 'TV/Phone/Internet', emoji: '📶' },
  { id: 'water', group: 'utilities', label: 'Water', emoji: '💧' },
  { id: 'utilities', group: 'utilities', label: 'Utilities - Other', emoji: '🔌' },
  { id: 'general', group: 'other', label: 'General', emoji: '📄' },
  { id: 'payment', group: 'other', label: 'Payment', emoji: '💸' },
];

const BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

export function getCategory(id: string): Category {
  return BY_ID.get(id) ?? BY_ID.get('general')!;
}

/** Words that suggest a category, for quick add and default guesses. */
const HINTS: [RegExp, string][] = [
  [/\b(dinner|lunch|breakfast|brunch|restaurant|cafe|coffee|pizza|sushi|burger|tacos?)\b/i, 'dining'],
  [/\b(groceries|grocery|supermarket|market)\b/i, 'groceries'],
  [/\b(beer|wine|drinks?|bar|pub|cocktails?)\b/i, 'liquor'],
  [/\b(rent|apartment|airbnb)\b/i, 'rent'],
  [/\b(uber|lyft|taxi|cab)\b/i, 'taxi'],
  [/\b(train|bus|metro|subway|tram)\b/i, 'bus_train'],
  [/\b(flight|plane|airline)\b/i, 'plane'],
  [/\b(hotel|hostel|motel)\b/i, 'hotel'],
  [/\b(gas|fuel|petrol)\b/i, 'fuel'],
  [/\b(parking)\b/i, 'parking'],
  [/\b(movie|movies|cinema)\b/i, 'movies'],
  [/\b(concert|tickets?|show)\b/i, 'entertainment'],
  [/\b(electric|electricity|power bill)\b/i, 'electricity'],
  [/\b(internet|wifi|phone bill)\b/i, 'internet'],
  [/\b(water bill)\b/i, 'water'],
  [/\b(gift|present)\b/i, 'gifts'],
];

export function guessCategory(description: string): string {
  for (const [pattern, id] of HINTS) if (pattern.test(description)) return id;
  return 'general';
}

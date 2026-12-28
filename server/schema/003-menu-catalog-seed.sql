BEGIN;

LOCK TABLE
  public.menu_categories,
  public.menu_items,
  public.menu_option_groups,
  public.menu_options
IN SHARE ROW EXCLUSIVE MODE;

DO $seed$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.menu_categories
    UNION ALL SELECT 1 FROM public.menu_items
    UNION ALL SELECT 1 FROM public.menu_option_groups
    UNION ALL SELECT 1 FROM public.menu_options
  ) THEN
    RAISE EXCEPTION 'Catalog seed stopped: the menu catalog already contains data.';
  END IF;
END;
$seed$;

INSERT INTO public.menu_categories (slug, name, sort_order)
VALUES
  ('burgers', 'Burgers', 10),
  ('pizza', 'Pizza', 20),
  ('sides', 'Sides', 30),
  ('drinks', 'Drinks', 40);

INSERT INTO public.menu_items (category_id, slug, name, description, price_cents)
SELECT c.id, sample.slug, sample.name, sample.description, sample.price_cents
FROM (VALUES
  ('burgers', 'classic-burger', 'Classic Burger',
   'Beef patty with lettuce, pickles, and house sauce.', 8990),
  ('pizza', 'margherita-pizza', 'Margherita Pizza',
   'Tomato sauce, mozzarella, and fresh basil.', 10990),
  ('sides', 'regular-fries', 'Regular Fries',
   'Crispy salted fries.', 2990),
  ('drinks', 'cola', 'Cola',
   'Chilled 330 ml cola.', 1990)
) AS sample(category_slug, slug, name, description, price_cents)
JOIN public.menu_categories c ON c.slug = sample.category_slug;

INSERT INTO public.menu_option_groups
  (menu_item_id, name, kind, min_selections, max_selections, sort_order)
SELECT i.id, sample.name, sample.kind, sample.minimum, sample.maximum, sample.sort_order
FROM (VALUES
  ('classic-burger', 'Choose a side', 'side', 1, 1, 10),
  ('classic-burger', 'Add a drink', 'drink', 0, 1, 20),
  ('classic-burger', 'Burger extras', 'extra', 0, 2, 30),
  ('classic-burger', 'Remove ingredients', 'removal', 0, 2, 40),
  ('margherita-pizza', 'Pizza toppings', 'extra', 0, 2, 10),
  ('margherita-pizza', 'Remove ingredients', 'removal', 0, 1, 20)
) AS sample(item_slug, name, kind, minimum, maximum, sort_order)
JOIN public.menu_items i ON i.slug = sample.item_slug;

INSERT INTO public.menu_options
  (option_group_id, group_kind, name, price_delta_cents, sort_order)
SELECT g.id, g.kind, sample.name, sample.price_delta_cents, sample.sort_order
FROM (VALUES
  ('classic-burger', 'Choose a side', 'Regular fries', 0, 10),
  ('classic-burger', 'Choose a side', 'Onion rings', 800, 20),
  ('classic-burger', 'Add a drink', 'Cola', 1990, 10),
  ('classic-burger', 'Burger extras', 'Cheddar', 1000, 10),
  ('classic-burger', 'Burger extras', 'Bacon', 1500, 20),
  ('classic-burger', 'Remove ingredients', 'No pickles', 0, 10),
  ('classic-burger', 'Remove ingredients', 'No house sauce', 0, 20),
  ('margherita-pizza', 'Pizza toppings', 'Extra mozzarella', 1800, 10),
  ('margherita-pizza', 'Pizza toppings', 'Mushrooms', 1200, 20),
  ('margherita-pizza', 'Remove ingredients', 'No basil', 0, 10)
) AS sample(item_slug, group_name, name, price_delta_cents, sort_order)
JOIN public.menu_items i ON i.slug = sample.item_slug
JOIN public.menu_option_groups g ON g.menu_item_id = i.id AND g.name = sample.group_name;

COMMIT;

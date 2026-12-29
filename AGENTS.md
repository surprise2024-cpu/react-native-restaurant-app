# Restaurant App — Project Instructions

## 1. Project objective

Build a complete, functional Restaurant App for the React Native Task 5 assignment.

The application must support customers and administrators.

The final restaurant brand name has not been selected. Always refer to it as "Restaurant App". Never invent or introduce a restaurant brand name without approval.

Functionality comes before decorative styling.

## 2. Technology stack — strict requirements

Use only the following application technologies:

- React Native
- Expo SDK 58
- TypeScript and TSX
- Expo Router
- Better Auth (authentication), Fastify (backend API), and Neon PostgreSQL (database)
- Redux Toolkit and React Redux
- Zod
- React Hook Form
- Lucide React Native
- AsyncStorage and Expo SecureStore where appropriate

Do not introduce Python, Flask, Django, Java, Kotlin, or unrelated programming languages or frameworks into this project.

Do not introduce complicated technologies, libraries, architecture or dependencies without first explaining why they are necessary and receiving approval.

Use `npx expo install` for Expo-compatible native dependencies.

## 3. Code simplicity and readability

- Write straightforward, beginner-friendly code.
- Prefer simple solutions over clever or unnecessarily sophisticated implementations.
- Avoid overengineering, unnecessary abstractions and excessive design patterns.
- Use meaningful names for variables, functions, components and files.
- Add helpful comments where they improve understanding.
- Keep components focused and reusable.
- Do not duplicate code unnecessarily.
- Every source file must contain no more than 300 lines.
- If a file approaches 300 lines, split it into sensible components or modules.
- Never sacrifice readability merely to reduce line count.

## 4. Project architecture

Follow the existing project structure.

Use these responsibilities:

- `src/app/`: Expo Router screens and layouts.
- `src/components/`: reusable app-specific UI components.
- `src/features/`: feature-specific functionality and logic.
- `src/services/`: Better Auth client and other API integrations.
- `src/store/`: Redux store and slices.
- `src/schemas/`: Zod validation schemas.
- `src/hooks/`: reusable React hooks.
- `src/constants/`: theme and application constants.
- `src/types/`: shared TypeScript types.

Do not recreate the project or replace its existing configuration unnecessarily.

Inspect existing files before editing them. Preserve working functionality.

## 5. Design requirements

The design must be warm, modern and food-inspired.

Use a consistent palette based on:

- Cream
- Warm beige
- Terracotta
- Dark brown
- Complementary neutral colours

Requirements:

- Support light and dark modes.
- Use pill-shaped buttons throughout the application.
- Use consistent typography, spacing and rounded corners.
- Use Lucide React Native for icons.
- Build original, reusable components for this application.
- Do not use Expo starter/demo screens as the final application UI.
- Do not use green as a default brand accent.
- Do not choose a final restaurant name without approval.

## 6. Customer functionality

Implement:

### Authentication and profile

- Register.
- Log in.
- Log out.
- Persist authenticated sessions.
- Manage customer profiles.
- Store name, surname, email, contact number and delivery address.
- Handle password recovery.

### Restaurant menu

- Browse food categories.
- Browse food items.
- Search and filter menu items.
- View item details.

### Meal customisation

- Select available sides.
- Select drinks.
- Add extras.
- Remove supported ingredients.
- Select quantities.
- Display the correct customised price.

### Shopping cart

- Add items.
- Edit quantities.
- Edit customisations.
- Remove items.
- Clear the cart.
- Calculate subtotals and totals accurately.

### Checkout and payments

- Select or enter a delivery address.
- Select a payment method.
- Display an order summary.
- Calculate totals.
- Support simulated/test payments only.

### Orders

- Place orders.
- Persist orders in Neon PostgreSQL through the Fastify API.
- Associate orders with the authenticated customer's user ID.
- Display order history and order status.

## 7. Administrator functionality

Implement a protected administrator dashboard.

Administrators must be able to:

- Manage restaurant information.
- Create, edit and delete food categories.
- Create, edit and delete menu items.
- View and manage orders.
- View relevant sales and order analytics.

Protect administrative access using appropriate authentication, database permissions and role checks. Never rely only on hiding admin screens in the UI.

## 8. Database and security

- Use Neon PostgreSQL through the Fastify API.
- Use Better Auth for authentication.
- Apply Row Level Security policies to relevant tables.
- Customers must only access their permitted records.
- Protect administrator operations.
- Never expose database connection strings, authentication secrets, or privileged credentials in client-side code.
- Keep configuration in environment variables.
- Never commit `.env` files.
- Never store real payment card numbers or CVVs.
- Use simulated/test payments only.
- Never claim a payment is real or successful unless the test flow confirms it.

## 9. Development roadmap

Follow these ten phases in order:

1. Foundation: project structure, navigation, theme, reusable components and backend configuration.
2. Authentication and customer profiles.
3. Restaurant menu and categories.
4. Meal customisation.
5. Shopping cart.
6. Checkout and simulated payments.
7. Order management and persistence.
8. Administrator dashboard and management.
9. Analytics and reporting.
10. Testing, security checks, documentation and final delivery.

Do not silently remove assignment requirements or skip phases.

Keep a clear record of completed, incomplete and blocked work.

Only mark a phase complete when all its requirements have been implemented and verified.

## 10. Development workflow

Before making changes:

1. Inspect the existing project.
2. Read the relevant files.
3. Explain the proposed changes.
4. Identify which files will be created or modified.
5. Work incrementally.

After making changes:

1. Summarise what changed.
2. List all created and modified files.
3. Report the exact line count of every edited source file.
4. Confirm every source file is at or below 300 lines.
5. Run the relevant checks.
6. Explain any errors honestly.

Do not rewrite working code without a clear reason.

Do not replace project configuration or upgrade Expo SDK without approval.

Do not install dependencies without explaining the need and obtaining approval.

Do not run Git commits, pushes, resets, rebases, branch deletions or other Git mutations without explicit permission.

## 11. Required quality checks

Run these commands after relevant implementation work:

`npx expo lint`

`npx tsc --noEmit`

Before final delivery, also run:

`npx expo-doctor`

Fix errors introduced by your changes.

Do not claim tests or checks passed unless you have actually run them and inspected the output.

## 12. Communication rules

- Explain technical decisions in simple language.
- Avoid unnecessary jargon.
- Do not overwhelm the user with large amounts of code or unrelated information.
- Do not introduce unnecessary technologies.
- Ask before making major architectural decisions.
- Ask before destructive changes.
- Report blockers instead of silently working around them.
- Do not claim functionality is complete until it has been tested.

The user is learning React Native and TypeScript. Keep the implementation understandable and maintainable.

## 13. Definition of done

The project is complete only when the required customer and administrator functionality works, data is persisted securely, the application has been tested, all source files respect the 300-line limit, and the assignment documentation and design reference are ready.

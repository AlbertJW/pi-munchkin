# UI Prototype

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). The code example is not changed. ste-ok: floating routing fetching winning handling -->

Make **some very different UI variants** on one route. The user changes between them with a floating bar at the bottom.
The user moves between the variants in the browser, selects one (or takes parts from each), and then removes the others.

If the question is about logic or state and not about how something looks, this is the wrong branch. Use [LOGIC.md](LOGIC.md).

## When this is the correct shape

- "How must this page look?"
- "I want to see some options for this dashboard before I decide."
- "Try a different layout for the settings screen."
- Each case where the user would use a day to select between three unclear mockups in the head.

## Two sub-shapes: use sub-shape A when possible

It is much easier to judge a UI prototype **next to the rest of the app**: the real header, sidebar, data and density.
A temporary route alone is empty: each variant looks good when it is isolated.
- Use sub-shape A each time there is a possible page that can hold the variants.
- Use sub-shape B only if the prototype has no page near it.

### Sub-shape A: a change to a page that exists (preferred)

The route already exists. The variants show **on the same route**, controlled by a `?variant=` URL search parameter.
The data fetch, the parameters and the authentication stay the same. Only the render changes.
This is the default. Select it if there is no specific reason not to.

Sometimes the prototype is for something that has no page yet, but that *would usually be part of a page*. Examples: a new section of the dashboard, a new card on the settings screen, or a new step in a flow that exists.
This is also sub-shape A. Put the variants in the host page.

### Sub-shape B: a new page (last choice)

Use this only if the prototype has no page that it can be part of. Examples: a fully new top-level surface, or a flow that you cannot put into a sensible page.

- Create a **temporary route** that obeys the routing convention that the project already uses. Do not invent a new top-level structure.
- Give it a name that clearly shows that it is a prototype. For example, include the word `prototype` in the path or the file name.
- Use the same `?variant=` pattern.

Before you select sub-shape B, make sure that there is no page where you can put it. An empty route hides design problems that a full page shows.

In the two sub-shapes, the floating bar at the bottom is the same.

## Procedure

### 1. State the question and select N

Use **3 variants** by default. With more than 5 variants, they are not very different any more, and they become noise. Thus, use 5 as the maximum.

Write the plan in one line. Put it in the location of the prototype, or in a comment at the top of the file:

> "Three variants of the settings page on the existing `/settings` route. Change between them with `?variant=`."

This works if the user is available to disagree, and also if the user is not available.

### 2. Make very different variants

Write a draft of each variant. Each variant must obey these items:

- The purpose of the page and the data that it can use.
- The component library or style system of the project (TailwindCSS, shadcn, MUI, plain CSS, or other).
- A clear exported component name, for example `VariantA`, `VariantB`, `VariantC`.

The variants must be **different in structure**: a different layout, a different hierarchy of information, and a different primary control. Different colors only are not enough.
Three card grids with small changes are not a UI prototype. They are only decoration.
If two drafts are too similar, make one again, with the explicit rule "do not use a card grid".

### 3. Connect them

Create one switcher component on the route:

```tsx
// pseudo-code, adapt to the project's framework
const variant = searchParams.get('variant') ?? 'A';
return (
  <>
    {variant === 'A' && <VariantA {...data} />}
    {variant === 'B' && <VariantB {...data} />}
    {variant === 'C' && <VariantC {...data} />}
    <PrototypeSwitcher variants={['A','B','C']} current={variant} />
  </>
);
```

- For sub-shape A (a page that exists): keep all the data fetch code above the switcher. Only the rendered subtree changes for each variant.
- For sub-shape B (a new page): the temporary route under `/prototype/<name>` contains the same switcher.

### 4. Build the floating switcher

Make a small bar with a fixed position at the bottom center of the screen. It has three parts:

- **Left arrow:** goes to the previous variant. After the first variant, it goes to the last.
- **Variant label:** shows the key of the current variant. If the variant exports a name, it also shows that name, for example `B (Sidebar layout)`.
- **Right arrow:** goes to the next variant. After the last variant, it goes to the first.

Behavior:

- A click on an arrow updates the URL search parameter. Use the router of the framework, for example `router.replace` on Next or `navigate` on React Router. Then the user can share the variant, and it stays after a reload.
- Keyboard: the `←` and `→` arrow keys also change the variant. Do not catch arrow keys when an `<input>`, a `<textarea>` or a `[contenteditable]` element has the focus.
- Make it look different from the page, for example a pill with high contrast and a small shadow. Then it is clear that it is not part of the design that the user examines.
- Hide it in production builds. Use `process.env.NODE_ENV !== 'production'` or an equivalent check. Then an unwanted merge of the prototype cannot send the bar to users.

Put the switcher in one shared component, so that the two sub-shapes can use it. Put it where the project keeps shared UI.

### 5. Give it to the user

Show the URL and the `?variant=` keys. The user will look at the variants when there is time.
The most useful feedback is usually **"I want the header from B with the sidebar from C"**. That is the real design that the user wants.

### 6. Record the answer and clean up

When one variant wins, record the answer: which variant, and why. Then record the prototype as the [SKILL](SKILL.md) describes.
Put the winner into the real code, and move the others to the temporary branch, not into main:

- **Sub-shape A:** put the winner into the page that exists. Remove the other variants and the switcher from main.
- **Sub-shape B:** make the winning variant a real route. Remove the temporary route and the switcher from main.

The full set of variants is the primary source. Thus, it goes to the temporary branch, not to the trash.
Variant components and switchers that stay in the main branch become old quickly, and they confuse the next reader.

## Anti-patterns

- **Variants that are different only in color or text.** That is a small change, not a prototype. Real variants are different in structure.
- **Too much shared code between variants.** A shared `<Header>` is correct. A shared `<Layout>` defeats the purpose. Each variant must be free to use a different layout.
- **Variants that are connected to real mutations.** Read-only prototypes are correct. If a variant must change data, connect it to a stub. The question is "how must this look", not "does the backend work".
- **A prototype that goes directly to production.** The variant code was written with the limits of a prototype (no tests, minimal error handling). Write it again correctly when you put it into the real code.

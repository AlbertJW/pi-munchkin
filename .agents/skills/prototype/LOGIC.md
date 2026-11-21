# Logic Prototype

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). ste-ok: handling -->

One HTML file that contains all that it needs (a **demo that you can share**). With it, any person can operate a state model with buttons.
Use it when the question is about **business logic, state transitions, or the shape of data**.
These are things that seem correct on paper, but that seem wrong when you test them with real cases.

It is one file with nothing to install. Thus, you can give it to a person who is not a developer, for example a designer, a PM or a domain expert.
That person can then test the model.
For this reason, it uses the words of that person, not the words of the code.

## When this is the correct shape

- "I am not sure if this state machine can do the edge case where X and then Y occur."
- "Can this data model show the case where..."
- "I want to test how the API must look before I write it."
- Each case where a person wants to **push buttons and watch the state change**.

If the question is "how must this look?", this is the wrong branch. Use [UI.md](UI.md).

## Procedure

### 1. State the question

Before you write code, write down the state model and the question of the prototype.
- Write one paragraph at the top of the demo, in a visible introduction, not only in a comment.
- A logic prototype that answers the wrong question is only waste. Thus, make the question explicit, so that a person can examine it later. The user can watch now, or come back to it later.

### 2. Isolate the logic in a portable module

Put the real logic (the part that answers the question) in one `<script>` block.
Write it as a small, pure module that you can move into the real codebase later. The page around it is temporary. This module is not temporary.

The correct shape depends on the question:

- **A pure reducer:** `(state, action) => state`. Good when actions are separate events and the state is one value.
- **A state machine:** explicit states and transitions. Good when "which actions are permitted now" is part of the question.
- **A small set of pure functions** on a plain data type. Good when there is no hidden current state, only transformations.
- **A class or module with a clear set of methods:** good when the logic owns internal state that continues.

- Select the shape that agrees best with the question. Do *not* select the shape that is easiest to connect to a page.
- Keep it pure: no DOM, no `document`, and no button handlers that go into it.
- The page calls the module. Nothing goes in the other direction.
- This makes the prototype useful after its own life. When the question has an answer, the proved reducer, machine or functions move into the real module without changes.

### 3. Build the HTML file that you can share

One file, plain HTML/CSS/JS: no framework, no bundler, no server.
All content is in the file, so that it opens with a double-click and still works when people send it by email. Any person must be able to run it if they open it.

Write it for a person who is not a developer.
- Each label uses **domain words**, not code words. The buttons and the state must read like the business, not like the reducer.
- Explain in plain words what occurs.

Use a clean hierarchy, from top to bottom:

1. **A title and an explanation of one line** that says what this demo lets you explore (the question from step 1).
2. **The current state:** the full related state in a panel that is easy to read (labelled fields, not a raw JSON dump).
   - Show it again after each click, so that the change is visible.
   - If it helps a person who is not a developer, mark what changed.
3. **Free-play buttons:** one button for each action, always available. Then any person can test the model in any sequence. Each click sends its action and shows the state again.
4. **Guided walkthroughs:** a set of **scenarios**, one in each tab.
   - Each tab contains a short description of the scenario in plain words: the situation that it makes, and what to watch.
   - Below the description are the **buttons to push** for that scenario, in sequence.
   - Each step is a real button. A click does that action and goes to the next step.
   - When a walkthrough starts, it sets a known first state. Then the scenario runs the same way each time.

Select scenarios that show the difficult cases, which are hard to think about on paper:
- the usual path;
- a difficult edge case;
- a try to do something that must not be permitted.

Make it beautiful but simple: clean typography, much space, and one accent color. No animations and no tricks: nothing must take attention from the state and the buttons.

### 4. Give it to the user

Send the file to the user, or open it for the user.
- The user will click through the walkthroughs and the free play when there is time.
- The important moments occur when the user says "wait, that must not be possible" or "I thought that X was different". Those are the bugs in the _idea_, and these bugs are the purpose of the prototype.
- If the user wants new actions or a new scenario, add them. Prototypes change.

### 5. Record the answer and the prototype

When the prototype has answered its question, record the answer. Then record the prototype as the [SKILL](SKILL.md) describes.
For a logic prototype:
- The proved reducer, machine or functions move into the real module. This is the decision.
- The HTML shell goes with them to the temporary branch that keeps the prototype as a primary source. It is one file that contains all that it needs, so it is still easy to run there.

## Anti-patterns

- **Do not add tests.** A prototype that needs tests is not a prototype.
- **Do not connect it to the real database.** Use state in memory, if the question is not specifically about persistence.
- **Do not make it general.** No "what if we want to support X later". The prototype answers one question.
- **Do not mix the logic and the page.** If the pure module refers to the DOM, `document` or button handlers, you cannot move it. Keep the page as a thin shell around a pure module.
- **Do not use a framework, a bundler or a server.** It is one file that the user opens with a double-click. A React app or a dev server stops it from being easy to share.
- **Do not put the HTML shell into production.** The page is made for clicks by hand. The logic module behind it is the part to keep.

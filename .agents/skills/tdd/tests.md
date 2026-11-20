# Good and Bad Tests

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). Code examples are not changed. -->

## Good Tests

**Integration style:** test through real interfaces, not through mocks of internal parts.

```typescript
// GOOD: Tests observable behavior
test("user can checkout with valid cart", async () => {
  const cart = createCart();
  cart.add(product);
  const result = await checkout(cart, paymentMethod);
  expect(result.status).toBe("confirmed");
});
```

Properties:

- It tests behavior that is important to users or callers.
- It uses only the public API.
- It stays correct after internal refactors.
- It describes WHAT, not HOW.
- It has one logical assertion for each test.

## Bad Tests

**Tests of implementation details:** they depend on the internal structure.

```typescript
// BAD: Tests implementation details
test("checkout calls paymentService.process", async () => {
  const mockPayment = jest.mock(paymentService);
  await checkout(cart, payment);
  expect(mockPayment.process).toHaveBeenCalledWith(cart.total);
});
```

Warning signs:

- The test makes mocks of internal collaborators.
- The test examines private methods.
- The test asserts on the number or the sequence of calls.
- The test fails after a refactor, but the behavior did not change.
- The test name describes HOW, not WHAT.
- The test examines the result through external means, not through the interface.

```typescript
// BAD: Bypasses interface to verify
test("createUser saves to database", async () => {
  await createUser({ name: "Alice" });
  const row = await db.query("SELECT * FROM users WHERE name = ?", ["Alice"]);
  expect(row).toBeDefined();
});

// GOOD: Verifies through interface
test("createUser makes user retrievable", async () => {
  const user = await createUser({ name: "Alice" });
  const retrieved = await getUser(user.id);
  expect(retrieved.name).toBe("Alice");
});
```

**Tautological tests:** the expected value repeats the implementation. Thus, the test always passes.

```typescript
// BAD: Expected value is recomputed the way the code computes it
test("calculateTotal sums line items", () => {
  const items = [{ price: 10 }, { price: 5 }];
  const expected = items.reduce((sum, i) => sum + i.price, 0);
  expect(calculateTotal(items)).toBe(expected);
});

// GOOD: Expected value is an independent, known literal
test("calculateTotal sums line items", () => {
  expect(calculateTotal([{ price: 10 }, { price: 5 }])).toBe(15);
});
```

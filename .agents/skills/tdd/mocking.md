# When to Mock

<!-- Written in ASD-STE100 (see ~/.pi/agent/STE_STYLE.md). Code examples are not changed. ste-ok: mocking -->

Make mocks only at **system boundaries**:

- External APIs (payment, email, and similar services)
- Databases (sometimes; use a test DB if possible)
- Time and random values
- File system (sometimes)

Do not make mocks of these items:

- Your own classes or modules
- Internal collaborators
- Items that you control

## Design for mocks

At system boundaries, design interfaces that are easy to replace with mocks:

**1. Use dependency injection**

Pass external dependencies into the function. Do not create them in the function:

```typescript
// Easy to mock
function processPayment(order, paymentClient) {
  return paymentClient.charge(order.total);
}

// Hard to mock
function processPayment(order) {
  const client = new StripeClient(process.env.STRIPE_KEY);
  return client.charge(order.total);
}
```

**2. Use SDK-style interfaces, not general fetch functions**

Create a specific function for each external operation. Do not use one general function with conditional logic:

```typescript
// GOOD: Each function is independently mockable
const api = {
  getUser: (id) => fetch(`/users/${id}`),
  getOrders: (userId) => fetch(`/users/${userId}/orders`),
  createOrder: (data) => fetch('/orders', { method: 'POST', body: data }),
};

// BAD: Mocking requires conditional logic inside the mock
const api = {
  fetch: (endpoint, options) => fetch(endpoint, options),
};
```

The SDK approach gives these results:
- Each mock returns one specific shape.
- There is no conditional logic in the test setup.
- It is easier to see which endpoints a test uses.
- Each endpoint has type safety.

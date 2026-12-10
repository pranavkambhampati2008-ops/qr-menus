"use strict";

function buildBill(orderDocuments, restaurantId) {
  if (!Array.isArray(orderDocuments) || typeof restaurantId !== "string" || !restaurantId) {
    throw new TypeError("A restaurant and order list are required.");
  }

  const billOrders = orderDocuments
    .filter(order => order.restaurantId === restaurantId)
    .filter(order => order.paymentStatus !== "paid" && order.status !== "cancelled")
    .map(order => {
      if (!Array.isArray(order.items) || !order.items.length) {
        throw new Error("An order has no valid item snapshot.");
      }
      const items = order.items.map(item => {
        const quantity = Number(item.quantity);
        const unitPrice = Number(item.unitPrice);
        const lineTotal = Number(item.lineTotal);
        if (!Number.isSafeInteger(quantity) || quantity < 1 ||
            !Number.isSafeInteger(unitPrice) || unitPrice < 1 ||
            !Number.isSafeInteger(lineTotal) || lineTotal !== quantity * unitPrice ||
            typeof item.name !== "string" || !item.name.trim()) {
          throw new Error("An order contains an invalid item snapshot.");
        }
        return { id: String(item.id), name: item.name, quantity, unitPrice, lineTotal };
      });
      const total = items.reduce((sum, item) => sum + item.lineTotal, 0);
      if (!Number.isSafeInteger(total) || total !== Number(order.total)) {
        throw new Error("An order total does not match its item snapshot.");
      }
      return {
        orderId: order.id,
        orderStatus: order.status,
        items,
        total
      };
    });

  if (!billOrders.length) return { orderCount: 0, subtotal: 0, total: 0, orders: [] };
  if (billOrders.length > 100 || billOrders.reduce((n, order) => n + order.items.length, 0) > 300) {
    throw new Error("This table visit is too large for one bill. Ask staff to review it.");
  }

  const subtotal = billOrders.reduce((sum, order) => sum + order.total, 0);
  if (!Number.isSafeInteger(subtotal) || subtotal < 1 || subtotal > 1000000) {
    throw new Error("The consolidated bill total is outside the permitted range.");
  }
  return { orderCount: billOrders.length, subtotal, total: subtotal, orders: billOrders };
}

module.exports = { buildBill };

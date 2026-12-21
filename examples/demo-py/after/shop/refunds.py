from shop.accounts import User


class RefundError(Exception):
    pass


def refund(user: User, order_total: float, amount: float) -> float:
    """Refund part of an order. Only admins may refund, and never more than the order total."""
    if not user.is_admin:
        raise RefundError("only admins can issue refunds")
    if amount <= 0:
        raise RefundError("refund must be positive")
    return min(amount, order_total)

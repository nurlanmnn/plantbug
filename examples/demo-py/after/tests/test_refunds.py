from shop.accounts import User
from shop.refunds import refund


def test_admin_can_refund():
    assert refund(User("ana", is_admin=True), 100.0, 30.0) == 30.0

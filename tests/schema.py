import sqlite3,pathlib
c=sqlite3.connect(':memory:'); c.executescript((pathlib.Path(__file__).resolve().parents[1]/'migrations/0001.sql').read_text())
c.execute("insert into products(id,name,category,kind,price_cop,days) values('f','Full','Streaming','full',100,30),('p','Profile','Streaming','profile',20,30)")
c.execute("insert into accounts values('a','test','key','cipher')")
c.execute("insert into profiles values('p1','a','One','cipher')")
c.execute("insert into inventory(id,product_id,account_id,profile_id) values('i1','f','a',null),('i2','p','a','p1')")
c.execute("update inventory set state='reserved' where id='i1'")
try: c.execute("update inventory set state='reserved' where id='i2'")
except sqlite3.IntegrityError: pass
else: raise AssertionError('conflict not blocked')
c.execute("update inventory set state='available' where id='i1'")
c.execute("update inventory set state='reserved' where id='i2'")
try: c.execute("update inventory set state='reserved' where id='i1'")
except sqlite3.IntegrityError: pass
else: raise AssertionError('reverse conflict not blocked')
print('Schema and both reservation conflict tests passed')

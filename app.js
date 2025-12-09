// app.js
const express = require('express');
const bodyParser = require('body-parser');
const methodOverride = require('method-override');
const expressLayouts = require('express-ejs-layouts');
const pool = require('./db');

const app = express();

// EJS + Layouts
app.set('view engine', 'ejs');
app.use(expressLayouts);
app.set('layout', 'layout');

app.use(express.static('public'));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(methodOverride('_method'));

// Home -> redirect to products
app.get('/', (req, res) => res.redirect('/admin/products'));

/* --- Produk --- */
app.get('/admin/products', async (req, res) => {
  const [products] = await pool.query(
    `SELECT p.*, s.quantity
     FROM products p
     LEFT JOIN stocks s ON s.product_id = p.id
     ORDER BY p.id`
  );
  res.render('products', { products });
});

/* --- Form pembelian --- */
app.get('/admin/purchases/new', async (req, res) => {
  const [products] = await pool.query(
    `SELECT p.id, p.name, p.price, s.quantity
     FROM products p
     LEFT JOIN stocks s ON s.product_id = p.id`
  );
  res.render('new_purchase', { products, errors: null, form: {} });
});

/* --- Buat pembelian (admin input) --- */
app.post('/admin/purchases', async (req, res) => {
  const product_id = parseInt(req.body.product_id);
  const qty = parseInt(req.body.qty);

  if (!product_id || !qty || qty <= 0) {
    return res.redirect('/admin/purchases/new');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // ambil stok & harga
    const [rows] = await conn.query(
      'SELECT p.price, s.quantity FROM products p JOIN stocks s ON p.id = s.product_id WHERE p.id = ?',
      [product_id]
    );

    if (rows.length === 0) throw new Error('Product not found');

    const { price, quantity } = rows[0];

    if (quantity < qty) {
      await conn.rollback();
      conn.release();
      return res.send('Stok tidak mencukupi.');
    }

    const total = (price * qty).toFixed(2);

    // insert pembelian
    await conn.query(
      'INSERT INTO purchases (product_id, qty, total, status) VALUES (?, ?, ?, ?)',
      [product_id, qty, total, 'completed']
    );

    // update stock
    await conn.query(
      'UPDATE stocks SET quantity = quantity - ? WHERE product_id = ?',
      [qty, product_id]
    );

    await conn.commit();
    res.redirect('/admin/purchases');
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).send('Error processing purchase: ' + err.message);
  } finally {
    conn.release();
  }
});

/* --- List pembelian --- */
app.get('/admin/purchases', async (req, res) => {
  const [purchases] = await pool.query(
    `SELECT pur.*, p.name as product_name
     FROM purchases pur
     JOIN products p ON p.id = pur.product_id
     ORDER BY pur.created_at DESC`
  );
  res.render('purchases', { purchases });
});

/* --- Cancel pembelian --- */
app.post('/admin/purchases/:id/cancel', async (req, res) => {
  const id = parseInt(req.params.id);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [rows] = await conn.query('SELECT * FROM purchases WHERE id = ? FOR UPDATE', [id]);
    if (rows.length === 0) {
      await conn.rollback();
      conn.release();
      return res.status(404).send('Purchase not found');
    }

    const purchase = rows[0];

    if (purchase.status === 'cancelled') {
      await conn.rollback();
      conn.release();
      return res.redirect('/admin/purchases');
    }

    await conn.query(
      'UPDATE purchases SET status = ?, cancelled_at = NOW() WHERE id = ?',
      ['cancelled', id]
    );

    await conn.query(
      'UPDATE stocks SET quantity = quantity + ? WHERE product_id = ?',
      [purchase.qty, purchase.product_id]
    );

    await conn.commit();
    res.redirect('/admin/purchases');
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).send('Error cancelling purchase: ' + err.message);
  } finally {
    conn.release();
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
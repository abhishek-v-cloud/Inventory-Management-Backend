const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const multer = require('multer');
const csv = require('csv-parser');
const fs = require('fs');
const path = require('path');
const { body, validationResult, param } = require('express-validator');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Create uploads directory if it doesn't exist
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Multer configuration for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + '-' + file.originalname);
  }
});

const upload = multer({ 
  storage: storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'text/csv' || file.originalname.endsWith('.csv')) {
      cb(null, true);
    } else {
      cb(new Error('Only CSV files are allowed'));
    }
  }
});

// Database initialization
const db = new sqlite3.Database('./inventory.db');

db.serialize(() => {
  // Create products table
  db.run(`CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    unit TEXT,
    category TEXT,
    brand TEXT,
    stock INTEGER NOT NULL DEFAULT 0,
    status TEXT,
    image TEXT
  )`);

  // Create inventory_logs table
  db.run(`CREATE TABLE IF NOT EXISTS inventory_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    old_stock INTEGER NOT NULL,
    new_stock INTEGER NOT NULL,
    changed_by TEXT DEFAULT 'admin',
    timestamp TEXT NOT NULL,
    FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE CASCADE
  )`);
});

// Helper function to handle database queries with promises
const dbGet = (query, params = []) => {
  return new Promise((resolve, reject) => {
    db.get(query, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

const dbAll = (query, params = []) => {
  return new Promise((resolve, reject) => {
    db.all(query, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

const dbRun = (query, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(query, params, function(err) {
      if (err) reject(err);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
};

// API ROUTES

// GET /api/products - Get all products
app.get('/api/products', async (req, res) => {
  try {
    const products = await dbAll('SELECT * FROM products ORDER BY id DESC');
    res.json(products);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/products/search?name=<query> - Search products by name
app.get('/api/products/search', async (req, res) => {
  try {
    const { name } = req.query;
    if (!name) {
      return res.status(400).json({ error: 'Name query parameter is required' });
    }
    
    const products = await dbAll(
      'SELECT * FROM products WHERE name LIKE ? ORDER BY id DESC',
      [`%${name}%`]
    );
    res.json(products);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/products/export - Export products to CSV (MUST be before /api/products/:id)
app.get('/api/products/export', async (req, res) => {
  try {
    const products = await dbAll('SELECT * FROM products ORDER BY id');

    // CSV headers
    const headers = ['id', 'name', 'unit', 'category', 'brand', 'stock', 'status', 'image'];
    
    // Convert to CSV
    let csvData = headers.join(',') + '\n';
    
    products.forEach(product => {
      const row = headers.map(header => {
        const value = product[header];
        // Escape commas and quotes in CSV
        if (value === null || value === undefined) return '';
        const stringValue = String(value);
        if (stringValue.includes(',') || stringValue.includes('"') || stringValue.includes('\n')) {
          return `"${stringValue.replace(/"/g, '""')}"`;
        }
        return stringValue;
      });
      csvData += row.join(',') + '\n';
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="products.csv"');
    res.status(200).send(csvData);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/products/:id - Get single product
app.get('/api/products/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const product = await dbGet('SELECT * FROM products WHERE id = ?', [id]);
    
    if (!product) {
      return res.status(404).json({ error: 'Product not found' });
    }
    
    res.json(product);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// PUT /api/products/:id - Update product
app.put('/api/products/:id', 
  [
    param('id').isInt().withMessage('Invalid product ID'),
    body('name').optional().trim().notEmpty().withMessage('Name cannot be empty'),
    body('stock').optional().isInt({ min: 0 }).withMessage('Stock must be a non-negative integer'),
    body('unit').optional(),
    body('category').optional(),
    body('brand').optional(),
    body('status').optional(),
    body('image').optional()
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { id } = req.params;
      const { name, unit, category, brand, stock, status, image } = req.body;

      // Check if product exists
      const existingProduct = await dbGet('SELECT * FROM products WHERE id = ?', [id]);
      if (!existingProduct) {
        return res.status(404).json({ error: 'Product not found' });
      }

      // Check name uniqueness (if name is being updated)
      if (name && name !== existingProduct.name) {
        const duplicate = await dbGet('SELECT id FROM products WHERE LOWER(name) = LOWER(?) AND id != ?', [name, id]);
        if (duplicate) {
          return res.status(400).json({ error: 'Product name already exists' });
        }
      }

      // Get old stock value for history tracking
      const oldStock = existingProduct.stock;
      const newStock = stock !== undefined ? stock : oldStock;

      // Build update query dynamically
      const updates = [];
      const values = [];

      if (name !== undefined) {
        updates.push('name = ?');
        values.push(name);
      }
      if (unit !== undefined) {
        updates.push('unit = ?');
        values.push(unit);
      }
      if (category !== undefined) {
        updates.push('category = ?');
        values.push(category);
      }
      if (brand !== undefined) {
        updates.push('brand = ?');
        values.push(brand);
      }
      if (stock !== undefined) {
        updates.push('stock = ?');
        values.push(stock);
      }
      if (status !== undefined) {
        updates.push('status = ?');
        values.push(status);
      }
      if (image !== undefined) {
        updates.push('image = ?');
        values.push(image);
      }

      if (updates.length === 0) {
        return res.status(400).json({ error: 'No fields to update' });
      }

      values.push(id);
      const query = `UPDATE products SET ${updates.join(', ')} WHERE id = ?`;

      await dbRun(query, values);

      // Track inventory history if stock changed
      if (oldStock !== newStock) {
        await dbRun(
          'INSERT INTO inventory_logs (product_id, old_stock, new_stock, changed_by, timestamp) VALUES (?, ?, ?, ?, ?)',
          [id, oldStock, newStock, req.body.changedBy || 'admin', new Date().toISOString()]
        );
      }

      // Fetch and return updated product
      const updatedProduct = await dbGet('SELECT * FROM products WHERE id = ?', [id]);
      res.json(updatedProduct);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

// POST /api/products - Create new product
app.post('/api/products',
  [
    body('name').trim().notEmpty().withMessage('Name is required'),
    body('stock').isInt({ min: 0 }).withMessage('Stock must be a non-negative integer'),
    body('unit').optional(),
    body('category').optional(),
    body('brand').optional(),
    body('status').optional(),
    body('image').optional()
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { name, unit, category, brand, stock, status, image } = req.body;

      // Check name uniqueness
      const duplicate = await dbGet('SELECT id FROM products WHERE LOWER(name) = LOWER(?)', [name]);
      if (duplicate) {
        return res.status(400).json({ error: 'Product name already exists' });
      }

      const result = await dbRun(
        'INSERT INTO products (name, unit, category, brand, stock, status, image) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [name, unit || null, category || null, brand || null, stock || 0, status || null, image || null]
      );

      const newProduct = await dbGet('SELECT * FROM products WHERE id = ?', [result.lastID]);
      res.status(201).json(newProduct);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

// DELETE /api/products/:id - Delete product
app.delete('/api/products/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    const product = await dbGet('SELECT * FROM products WHERE id = ?', [id]);
    if (!product) {
      return res.status(404).json({ error: 'Product not found' });
    }

    await dbRun('DELETE FROM products WHERE id = ?', [id]);
    res.json({ message: 'Product deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/products/import - Import products from CSV
app.post('/api/products/import', upload.single('csvFile'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No CSV file uploaded' });
    }

    const filePath = req.file.path;
    const results = [];
    const duplicates = [];
    let added = 0;
    let skipped = 0;

    fs.createReadStream(filePath)
      .pipe(csv())
      .on('data', (row) => {
        results.push(row);
      })
      .on('end', async () => {
        try {
          for (const row of results) {
            const name = row.name?.trim();
            if (!name) {
              skipped++;
              continue;
            }

            // Check for duplicate (case-insensitive)
            const existing = await dbGet('SELECT id FROM products WHERE LOWER(name) = LOWER(?)', [name]);
            
            if (existing) {
              skipped++;
              duplicates.push({ name, existingId: existing.id });
              continue;
            }

            // Insert new product
            const stock = parseInt(row.stock) || 0;
            await dbRun(
              'INSERT INTO products (name, unit, category, brand, stock, status, image) VALUES (?, ?, ?, ?, ?, ?, ?)',
              [
                name,
                row.unit?.trim() || null,
                row.category?.trim() || null,
                row.brand?.trim() || null,
                stock,
                row.status?.trim() || null,
                row.image?.trim() || null
              ]
            );
            added++;
          }

          // Clean up uploaded file
          if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
          }

          res.json({
            added,
            skipped,
            duplicates
          });
        } catch (error) {
          // Clean up uploaded file on error
          if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
          }
          res.status(500).json({ error: error.message });
        }
      })
      .on('error', (error) => {
        // Clean up uploaded file on error
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
        res.status(500).json({ error: error.message });
      });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET /api/products/:id/history - Get inventory history for a product
app.get('/api/products/:id/history', async (req, res) => {
  try {
    const { id } = req.params;
    
    const product = await dbGet('SELECT * FROM products WHERE id = ?', [id]);
    if (!product) {
      return res.status(404).json({ error: 'Product not found' });
    }

    const history = await dbAll(
      'SELECT * FROM inventory_logs WHERE product_id = ? ORDER BY timestamp DESC',
      [id]
    );

    res.json(history);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', message: 'Server is running' });
});

// Start server
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
  console.log(`API available at http://localhost:${PORT}/api`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  db.close((err) => {
    if (err) {
      console.error(err.message);
    }
    console.log('Database connection closed.');
    process.exit(0);
  });
});


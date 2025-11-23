# Inventory Management Backend

This is the backend API for the Inventory Management System.

## Tech Stack and Dependencies

- Node.js with Express.js framework
- SQLite3 database (file-based)
- Middleware: CORS, Multer (file uploads), Express-validator (request validation), CSV-parser
- Environment variable management with dotenv

Dependencies:
- express
- sqlite3
- cors
- multer
- csv-parser
- express-validator
- dotenv

Dev Dependencies:
- nodemon (development server reload)

## Setup and Installation

1. Clone the repository and navigate to the `backend` directory:
   ```bash
   cd backend
   ```

2. Install the dependencies:
   ```bash
   npm install
   ```

3. Create a `.env` file in the backend root (if you want to specify custom config, e.g. PORT):
   ```
   PORT=5000
   ```

4. Ensure the `uploads/` directory exists for file uploads (created automatically if missing when starting server).

## Running the Backend Server

- To start the server in production mode:
  ```bash
  npm start
  ```

- To start the server in development mode with auto-reload (needs nodemon):
  ```bash
  npm run dev
  ```

The server will run on `http://localhost:5000` by default (or the port specified in `.env`).

## API Endpoints Overview

- `GET /api/products` - Get all products
- `GET /api/products/search?name=<query>` - Search products by name
- `GET /api/products/export` - Export products to CSV
- `GET /api/products/:id` - Get single product by ID
- `PUT /api/products/:id` - Update a product
- `POST /api/products` - Create a new product
- `DELETE /api/products/:id` - Delete a product by ID
- `POST /api/products/import` - Import products from CSV file upload (`csvFile` field)
- `GET /api/products/:id/history` - Get inventory history for a product
- `GET /api/health` - Health check endpoint (returns server status)

## Database

The backend uses an SQLite3 database file named `inventory.db` in the backend root directory. It includes the following tables:

- `products`: Stores product details.
- `inventory_logs`: Stores inventory change history per product.

## File Uploads

Uploaded CSV files for product import are saved to the `uploads/` directory temporarily and deleted after processing.



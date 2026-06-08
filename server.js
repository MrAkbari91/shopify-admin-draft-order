/**
 * =========================================================
 * Shopify Order + Draft Order + Customer API
 * =========================================================
 *
 * FEATURES
 * ---------------------------------------------------------
 * ✅ Create Customer
 * ✅ Create Order
 * ✅ Create Draft Order
 * ✅ Auto Customer Attach
 * ✅ File Logging System
 * ✅ Error Logging
 * ✅ Success Logging
 * ✅ Request Logging
 * ✅ Validation
 * ✅ Timeout Protection
 * ✅ Security Middleware
 *
 * =========================================================
 * REQUIRED PACKAGES
 * =========================================================
 *
 * npm install express cors helmet morgan dotenv express-rate-limit
 *
 * =========================================================
 * REQUIRED .env
 * =========================================================
 *
 * SHOPIFY_STORE=your-store.myshopify.com
 * SHOPIFY_ACCESS_TOKEN=shpat_xxxxxxxxx
 * PORT=3000
 *
 * =========================================================
 */

require("dotenv").config();

// =========================================================
// IMPORT PACKAGES
// =========================================================

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");

const fs = require("fs");
const path = require("path");

// =========================================================
// INITIALIZE APP
// =========================================================

const app = express();

// =========================================================
// CONFIG
// =========================================================

const PORT = process.env.PORT || 3000;

const SHOP = process.env.SHOPIFY_STORE;

const ACCESS_TOKEN = process.env.SHOPIFY_ACCESS_TOKEN;

const API_VERSION = "2026-04";

// =========================================================
// VALIDATE ENV
// =========================================================

if (!SHOP || !ACCESS_TOKEN) {
  console.error("❌ Missing environment variables");

  process.exit(1);
}

// =========================================================
// CREATE LOG DIRECTORY
// =========================================================

const logDir = path.join(__dirname, "logs");

if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir);
}

// =========================================================
// LOGGER FUNCTION
// =========================================================

/**
 * Log file example:
 *
 * logs/app.log
 */

function writeLog(type, message, data = null) {
  try {
    const timestamp = new Date().toISOString();

    const logMessage = `
====================================================
[${timestamp}] [${type}]
MESSAGE: ${message}
DATA: ${JSON.stringify(data, null, 2)}
====================================================
`;

    // Console Log
    console.log(logMessage);

    // File Log
    fs.appendFileSync(path.join(logDir, "app.log"), logMessage);
  } catch (error) {
    console.error("LOG ERROR:", error);
  }
}

// =========================================================
// MIDDLEWARE
// =========================================================

app.use(helmet());

app.use(
  cors({
    origin: "*",
  }),
);

app.use(
  express.json({
    limit: "10mb",
  }),
);

app.use(morgan("dev"));

// =========================================================
// RATE LIMITER
// =========================================================

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,

  max: 100,

  standardHeaders: true,

  legacyHeaders: false,

  message: {
    success: false,
    message: "Too many requests",
  },
});

app.use(limiter);

// =========================================================
// HELPER FUNCTION
// SHOPIFY REQUEST
// =========================================================

async function shopifyRequest(endpoint, method, body) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, 15000);

  try {
    writeLog("REQUEST", `Shopify API Request`, {
      endpoint,
      method,
    });

    const response = await fetch(
      `https://${SHOP}/admin/api/${API_VERSION}/${endpoint}`,
      {
        method,

        headers: {
          "Content-Type": "application/json",

          "X-Shopify-Access-Token": ACCESS_TOKEN,
        },

        body: method !== "GET" ? JSON.stringify(body) : undefined,

        signal: controller.signal,
      },
    );

    clearTimeout(timeout);

    const data = await response.json();

    // writeLog("RESPONSE", `Shopify API Response`, {
    //   endpoint,
    //   status: response.status,
    //   data,
    // });

    return {
      ok: response.ok,
      status: response.status,
      data,
    };
  } catch (error) {
    clearTimeout(timeout);

    // writeLog("ERROR", "Shopify Request Failed", {
    //   endpoint,
    //   error: error.message,
    // });

    throw error;
  }
}

// =========================================================
// VALIDATION
// =========================================================

function validateBody(body) {
  const { name, email, variant_id, quantity } = body;

  // Name
  if (!name || typeof name !== "string") {
    return "Valid name is required";
  }

  // Variant ID
  if (!variant_id || isNaN(Number(variant_id))) {
    return "Valid variant ID is required";
  }

  // Email
  if (email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(email)) {
      return "Invalid email format";
    }
  }

  // Quantity
  if (quantity && Number(quantity) <= 0) {
    return "Quantity must be greater than 0";
  }

  return null;
}

// =========================================================
// BUILD CUSTOM PROPERTIES
// =========================================================

function buildProperties({ name, phone, email, type, metal, diamondType, budget, message, reference_file }) {
  const properties = [
    {
      name: "Full Name",
      value: name,
    },
    {
      name: "Phone",
      value: phone || "Not provided",
    },
    {
      name: "Email",
      value: email || "Not provided",
    },
  ];

  if (type) {
    properties.push({ name: "Jewellery Type", value: type });
  }
  if (metal) {
    properties.push({ name: "Metal", value: metal });
  }
  if (diamondType) {
    properties.push({ name: "Stone Type", value: diamondType });
  }
  if (budget) {
    properties.push({ name: "Budget", value: budget });
  }
  if (message) {
    properties.push({ name: "Additional Notes", value: message });
  }
  if (reference_file) {
    properties.push({ name: "Reference Image", value: reference_file });
  }

  return properties;
}

// =========================================================
// CREATE / FIND CUSTOMER
// =========================================================

async function createCustomer({ name, email, phone }) {
  try {
    // Email Required
    if (!email) {
      writeLog("CUSTOMER", "Customer skipped because email missing");

      return null;
    }

    // =====================================================
    // SEARCH EXISTING CUSTOMER
    // =====================================================

    const searchResponse = await shopifyRequest(
      `customers/search.json?query=email:${email}`,
      "GET",
    );

    // Existing Customer
    if (
      searchResponse.ok &&
      searchResponse.data.customers &&
      searchResponse.data.customers.length > 0
    ) {
      const existingCustomer = searchResponse.data.customers[0];

      writeLog("CUSTOMER", "Existing customer found", {
        customer_id: existingCustomer.id,
        email,
      });

      return existingCustomer;
    }

    // =====================================================
    // CREATE NEW CUSTOMER
    // =====================================================

    const customerData = {
      customer: {
        first_name: name,

        email,

        /**
         * IMPORTANT
         * Shopify needs phone in international format
         * Example:
         * +919999999999
         */
        phone: phone || undefined,

        verified_email: true,

        tags: "api-customer",
      },
    };

    const response = await shopifyRequest(
      "customers.json",
      "POST",
      customerData,
    );

    if (!response.ok) {
      writeLog("CUSTOMER_ERROR", "Customer creation failed", response.data);

      return null;
    }

    writeLog("CUSTOMER_SUCCESS", "Customer created successfully", {
      customer_id: response.data.customer.id,
      email,
    });

    return response.data.customer;
  } catch (error) {
    writeLog("CUSTOMER_ERROR", "Customer create exception", {
      error: error.message,
    });

    return null;
  }
}

// =========================================================
// HEALTH ROUTE
// =========================================================

app.get("/", (req, res) => {
  return res.status(200).json({
    success: true,
    message:
      "👋 Hello human! This API is working perfectly. No need to keep checking me like I’m your crush 😏",
  });
});

// =========================================================
// CREATE ORDER
// =========================================================

app.post("/api/create-order", async (req, res) => {
  try {
    writeLog("ORDER_REQUEST", "Create order request received", req.body);

    const {
      name,
      phone,
      email,
      reference_file,
      variant_id,
      quantity,
      type,
      metal,
      diamondType,
      budget,
      message,
    } = req.body;

    // =====================================================
    // VALIDATION
    // =====================================================

    const validationError = validateBody(req.body);

    if (validationError) {
      writeLog("ORDER_VALIDATION_ERROR", validationError);

      return res.status(400).json({
        success: false,
        message: validationError,
      });
    }

    const finalQuantity = Number(quantity) > 0 ? Number(quantity) : 1;

    // =====================================================
    // CREATE CUSTOMER
    // =====================================================

    const customer = await createCustomer({
      name,
      email,
      phone,
    });

    // =====================================================
    // ORDER PAYLOAD
    // =====================================================

    const orderData = {
      order: {
        line_items: [
          {
            variant_id: Number(variant_id),

            quantity: finalQuantity,

            properties: buildProperties({
              name,
              phone,
              email,
              type,
              metal,
              diamondType,
              budget,
              message,
              reference_file,
            }),
          },
        ],

        customer: customer
          ? {
              id: customer.id,
            }
          : undefined,

        /**
         * IMPORTANT
         * Phone Number visible in Shopify Order
         */
        billing_address: {
          phone: phone || "",
          first_name: name,
        },

        shipping_address: {
          phone: phone || "",
          first_name: name,
        },

        email: email || undefined,

        phone: phone || undefined,

        note: "Custom design order",

        tags: "custom-design,api-order",

        financial_status: "pending",
      },
    };

    // =====================================================
    // CREATE ORDER
    // =====================================================

    const response = await shopifyRequest("orders.json", "POST", orderData);

    // Error
    if (!response.ok) {
      writeLog("ORDER_ERROR", "Order creation failed", response.data);

      return res.status(response.status).json({
        success: false,
        message: "Order creation failed",
        shopify_response: response.data,
      });
    }

    // Success
    writeLog("ORDER_SUCCESS", "Order created successfully", {
      order_id: response.data.order.id,
    });

    return res.status(200).json({
      success: true,
      message: "Order created successfully",

      customer_id: customer?.id || null,

      order_id: response.data.order.id,

      order_name: response.data.order.name,

      order_number: response.data.order.order_number,

      created_at: response.data.order.created_at,
    });
  } catch (error) {
    writeLog("ORDER_FATAL_ERROR", "Order API failed", {
      error: error.message,
    });

    return res.status(500).json({
      success: false,
      message: error.message || "Internal server error",
    });
  }
});

// =========================================================
// CREATE DRAFT ORDER
// =========================================================

app.post("/api/create-draft-order", async (req, res) => {
  try {
    writeLog(
      "DRAFT_ORDER_REQUEST",
      "Create draft order request received",
      req.body,
    );

    const {
      name,
      phone,
      email,
      reference_file,
      variant_id,
      quantity,
      type,
      metal,
      diamondType,
      budget,
      message,
    } = req.body;

    // ===================================================
    // VALIDATION
    // ===================================================

    const validationError = validateBody(req.body);

    if (validationError) {
      writeLog("DRAFT_ORDER_VALIDATION_ERROR", validationError);

      return res.status(400).json({
        success: false,
        message: validationError,
      });
    }

    const finalQuantity = Number(quantity) > 0 ? Number(quantity) : 1;

    // ===================================================
    // CREATE CUSTOMER
    // ===================================================

    const customer = await createCustomer({
      name,
      email,
      phone,
    });

    // ===================================================
    // DRAFT ORDER PAYLOAD
    // ===================================================

    const draftOrderData = {
      draft_order: {
        line_items: [
          {
            variant_id: Number(variant_id),

            quantity: finalQuantity,

            properties: buildProperties({
              name,
              phone,
              email,
              type,
              metal,
              diamondType,
              budget,
              message,
              reference_file,
            }),
          },
        ],

        customer: customer
          ? {
              id: customer.id,
            }
          : undefined,

        /**
         * IMPORTANT FIX
         * Add shipping address + billing address
         * for phone visibility in dashboard
         */
        billing_address: {
          first_name: name,

          phone: phone || "",
        },

        shipping_address: {
          first_name: name,

          phone: phone || "",
        },

        email: email || undefined,

        phone: phone || undefined,

        note: "Custom design draft order",

        note_attributes: [
          {
            name: "Handled By",
            value: "",
          },
          {
            name: "Order Type",
            value: "Custom Draft Order",
          },
        ],

        tags: "custom-design,draft-order",

        use_customer_default_address: true,
      },
    };

    // ===================================================
    // CREATE DRAFT ORDER
    // ===================================================

    const response = await shopifyRequest(
      "draft_orders.json",
      "POST",
      draftOrderData,
    );

    // Error
    if (!response.ok) {
      writeLog(
        "DRAFT_ORDER_ERROR",
        "Draft order creation failed",
        response.data,
      );

      return res.status(response.status).json({
        success: false,
        message: "Draft order creation failed",

        shopify_response: response.data,
      });
    }

    const draftOrder = response.data.draft_order;

    // Success
    writeLog("DRAFT_ORDER_SUCCESS", "Draft order created successfully", {
      draft_order_id: draftOrder.id,
    });

    return res.status(200).json({
      success: true,

      message: "Draft order created successfully",

      customer_id: customer?.id || null,

      draft_order_id: draftOrder.id,

      invoice_url: draftOrder.invoice_url,

      order_name: draftOrder.name,

      status: draftOrder.status,

      created_at: draftOrder.created_at,
    });
  } catch (error) {
    writeLog("DRAFT_ORDER_FATAL_ERROR", "Draft order API failed", {
      error: error.message,
    });

    return res.status(500).json({
      success: false,
      message: error.message || "Internal server error",
    });
  }
});

// =========================================================
// GLOBAL ERROR HANDLER
// =========================================================

app.use((err, req, res, next) => {
  writeLog("GLOBAL_ERROR", "Unhandled server error", {
    error: err.message,
  });

  return res.status(500).json({
    success: false,
    message: "Something went wrong",
  });
});

// =========================================================
// START SERVER
// =========================================================

app.listen(PORT, () => {
  writeLog("SERVER", `Server running on port ${PORT}`);

  console.log(`🚀 Server running on port ${PORT}`);
});

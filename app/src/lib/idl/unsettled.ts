/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/unsettled.json`.
 */
export type Unsettled = {
  "address": "9oLrCa8tzE6pM56MH28ap98u3EMN19niPGGULgHYnwxf",
  "metadata": {
    "name": "unsettled",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Created with Anchor"
  },
  "instructions": [
    {
      "name": "applyRiskParams",
      "discriminator": [
        128,
        224,
        149,
        118,
        237,
        66,
        179,
        240
      ],
      "accounts": [
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "cancelOrder",
      "docs": [
        "`order_id = 0` cancels all of the trader's orders."
      ],
      "discriminator": [
        95,
        129,
        237,
        240,
        8,
        49,
        223,
        132
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        },
        {
          "name": "index",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  100,
                  101,
                  120
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "slot",
          "type": "u16"
        },
        {
          "name": "orderId",
          "type": "u64"
        }
      ]
    },
    {
      "name": "closeTrader",
      "docs": [
        "Free a flat trader slot (owner any time; anyone if it holds ≤ $10). Balance goes to the owner."
      ],
      "discriminator": [
        26,
        12,
        56,
        104,
        212,
        12,
        186,
        205
      ],
      "accounts": [
        {
          "name": "caller",
          "signer": true
        },
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "ownerCollateral",
          "docs": [
            "The slot owner's token account for the collateral mint (checked in the handler)."
          ],
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "slot",
          "type": "u16"
        }
      ]
    },
    {
      "name": "crankFunding",
      "discriminator": [
        83,
        30,
        120,
        80,
        177,
        60,
        27,
        119
      ],
      "accounts": [
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        },
        {
          "name": "index",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  100,
                  101,
                  120
                ]
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "createLadder",
      "discriminator": [
        58,
        134,
        172,
        38,
        189,
        119,
        207,
        108
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "ladder",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  97,
                  100,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "config.ladderCount",
                "account": "config"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "expiryTs",
          "type": "i64"
        },
        {
          "name": "strikes",
          "type": {
            "vec": "u64"
          }
        }
      ]
    },
    {
      "name": "createLadderMarket",
      "discriminator": [
        154,
        163,
        245,
        209,
        191,
        153,
        240,
        244
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "ladder",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  97,
                  100,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "ladder.id",
                "account": "ladder"
              }
            ]
          }
        },
        {
          "name": "wallet",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  119,
                  97,
                  108,
                  108,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true
        },
        {
          "name": "collateralMint"
        },
        {
          "name": "yesMint",
          "writable": true
        },
        {
          "name": "noMint",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true
        },
        {
          "name": "yesMetadata",
          "writable": true
        },
        {
          "name": "noMetadata",
          "writable": true
        },
        {
          "name": "tokenMetadataProgram",
          "address": "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s"
        },
        {
          "name": "rent"
        },
        {
          "name": "tokenProgram"
        },
        {
          "name": "pmAmmProgram",
          "address": "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "strikeIndex",
          "type": "u8"
        },
        {
          "name": "marketId",
          "type": "u64"
        },
        {
          "name": "initialPriceBps",
          "type": "u16"
        }
      ]
    },
    {
      "name": "deposit",
      "discriminator": [
        242,
        35,
        198,
        137,
        82,
        225,
        242,
        182
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        },
        {
          "name": "index",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  100,
                  101,
                  120
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "userCollateral",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "slot",
          "type": "u16"
        },
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "executeTrigger",
      "docs": [
        "Permissionless: closes a position whose take-profit or stop-loss has been reached."
      ],
      "discriminator": [
        158,
        99,
        201,
        137,
        192,
        20,
        236,
        136
      ],
      "accounts": [
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        },
        {
          "name": "index",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  100,
                  101,
                  120
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "slot",
          "type": "u16"
        }
      ]
    },
    {
      "name": "initPerp",
      "discriminator": [
        143,
        249,
        97,
        133,
        87,
        198,
        250,
        147
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        },
        {
          "name": "collateralMint"
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "params",
          "type": {
            "defined": {
              "name": "riskParams"
            }
          }
        }
      ]
    },
    {
      "name": "initializeConfig",
      "discriminator": [
        208,
        127,
        21,
        1,
        194,
        190,
        196,
        70
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "index",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  100,
                  101,
                  120
                ]
              }
            ]
          }
        },
        {
          "name": "wallet",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  119,
                  97,
                  108,
                  108,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "collateralMint"
        },
        {
          "name": "program",
          "docs": [
            "This program, so the config can only be created by its upgrade authority",
            "(nobody can front-run the deploy and become admin)."
          ],
          "address": "9oLrCa8tzE6pM56MH28ap98u3EMN19niPGGULgHYnwxf"
        },
        {
          "name": "programData",
          "docs": [
            "The program's ProgramData account (required when the program is upgradeable)."
          ],
          "optional": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "priceFeedId",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "liquidate",
      "discriminator": [
        223,
        179,
        226,
        125,
        48,
        46,
        39,
        74
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        },
        {
          "name": "index",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  100,
                  101,
                  120
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "targetSlot",
          "type": "u16"
        },
        {
          "name": "liquidatorSlot",
          "type": "u16"
        }
      ]
    },
    {
      "name": "placeOrder",
      "discriminator": [
        51,
        194,
        155,
        175,
        109,
        130,
        96,
        106
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        },
        {
          "name": "index",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  100,
                  101,
                  120
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "slot",
          "type": "u16"
        },
        {
          "name": "side",
          "type": {
            "defined": {
              "name": "orderSide"
            }
          }
        },
        {
          "name": "priceBps",
          "type": "u32"
        },
        {
          "name": "qty",
          "type": "u64"
        },
        {
          "name": "ioc",
          "type": "bool"
        }
      ]
    },
    {
      "name": "registerTrader",
      "discriminator": [
        75,
        243,
        224,
        167,
        1,
        5,
        51,
        32
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        }
      ],
      "args": [],
      "returns": "u16"
    },
    {
      "name": "resolveLadderMarket",
      "discriminator": [
        150,
        80,
        139,
        103,
        60,
        154,
        214,
        119
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "ladder",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  97,
                  100,
                  100,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "ladder.id",
                "account": "ladder"
              }
            ]
          }
        },
        {
          "name": "wallet",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  119,
                  97,
                  108,
                  108,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "market",
          "writable": true
        },
        {
          "name": "priceUpdate"
        },
        {
          "name": "pmAmmProgram",
          "address": "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"
        }
      ],
      "args": [
        {
          "name": "strikeIndex",
          "type": "u8"
        }
      ]
    },
    {
      "name": "setRiskParams",
      "discriminator": [
        203,
        154,
        198,
        239,
        21,
        242,
        173,
        235
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true
        },
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "params",
          "type": {
            "defined": {
              "name": "riskParams"
            }
          }
        }
      ]
    },
    {
      "name": "setTriggers",
      "docs": [
        "Take-profit / stop-loss on the FEAR30 EMA for the caller's position (0 = off)."
      ],
      "discriminator": [
        28,
        175,
        115,
        134,
        112,
        29,
        71,
        250
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        },
        {
          "name": "index",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  100,
                  101,
                  120
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "slot",
          "type": "u16"
        },
        {
          "name": "tpBps",
          "type": "u32"
        },
        {
          "name": "slBps",
          "type": "u32"
        }
      ]
    },
    {
      "name": "sweepFees",
      "docs": [
        "Admin: move ladder creator fees (protocol revenue) out of the wallet PDA's USDC account."
      ],
      "discriminator": [
        175,
        225,
        98,
        71,
        118,
        66,
        34,
        148
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "wallet",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  119,
                  97,
                  108,
                  108,
                  101,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "feeAccount",
          "writable": true
        },
        {
          "name": "destination",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "updateIndex",
      "discriminator": [
        102,
        132,
        25,
        95,
        6,
        162,
        53,
        33
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "index",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  100,
                  101,
                  120
                ]
              }
            ]
          }
        },
        {
          "name": "priceUpdate"
        }
      ],
      "args": [
        {
          "name": "ladderCount",
          "type": "u8"
        }
      ]
    },
    {
      "name": "withdraw",
      "discriminator": [
        183,
        18,
        70,
        156,
        148,
        109,
        161,
        34
      ],
      "accounts": [
        {
          "name": "owner",
          "signer": true
        },
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        },
        {
          "name": "index",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  100,
                  101,
                  120
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "userCollateral",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "slot",
          "type": "u16"
        },
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "withdrawProtocolFees",
      "docs": [
        "Admin: withdraw the perp's protocol share of taker fees (never collateral or insurance). `0` = all."
      ],
      "discriminator": [
        11,
        68,
        165,
        98,
        18,
        208,
        134,
        73
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true
        },
        {
          "name": "perp",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112
                ]
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  112,
                  95,
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              }
            ]
          }
        },
        {
          "name": "destination",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "fearIndex",
      "discriminator": [
        56,
        249,
        137,
        17,
        105,
        163,
        90,
        141
      ]
    },
    {
      "name": "ladder",
      "discriminator": [
        125,
        146,
        35,
        254,
        42,
        7,
        204,
        222
      ]
    },
    {
      "name": "perp",
      "discriminator": [
        107,
        8,
        100,
        150,
        210,
        238,
        24,
        7
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "unauthorized",
      "msg": "Only the admin can do this"
    },
    {
      "code": 6001,
      "name": "invalidStrikes",
      "msg": "Strikes must be 1-8 positive values in ascending order"
    },
    {
      "code": 6002,
      "name": "invalidExpiry",
      "msg": "Expiry must be at least 5 minutes in the future"
    },
    {
      "code": 6003,
      "name": "invalidStrikeIndex",
      "msg": "Strike index out of range"
    },
    {
      "code": 6004,
      "name": "marketAlreadyCreated",
      "msg": "A market already exists for this strike"
    },
    {
      "code": 6005,
      "name": "marketNotCreated",
      "msg": "No market has been created for this strike"
    },
    {
      "code": 6006,
      "name": "accountMismatch",
      "msg": "Account does not match the expected address"
    },
    {
      "code": 6007,
      "name": "notExpired",
      "msg": "Ladder has not expired yet"
    },
    {
      "code": 6008,
      "name": "alreadyResolved",
      "msg": "This strike is already resolved"
    },
    {
      "code": 6009,
      "name": "invalidPriceAccount",
      "msg": "Price account is not a valid Pyth PriceUpdateV2"
    },
    {
      "code": 6010,
      "name": "priceNotFullyVerified",
      "msg": "Pyth update is not fully verified"
    },
    {
      "code": 6011,
      "name": "wrongPriceFeed",
      "msg": "Pyth update is for a different price feed"
    },
    {
      "code": 6012,
      "name": "priceOutsideWindow",
      "msg": "Pyth price was not published inside the settlement window"
    },
    {
      "code": 6013,
      "name": "priceTooUncertain",
      "msg": "Pyth confidence interval is too wide"
    },
    {
      "code": 6014,
      "name": "invalidPrice",
      "msg": "Pyth price is not positive or has an unsupported exponent"
    },
    {
      "code": 6015,
      "name": "nameTooLong",
      "msg": "Market name is too long"
    },
    {
      "code": 6016,
      "name": "staleSpot",
      "msg": "Pyth spot price is too old"
    },
    {
      "code": 6017,
      "name": "badIndexAccounts",
      "msg": "Pass 1 or 2 ladders, each followed by its created markets in strike order"
    },
    {
      "code": 6018,
      "name": "noUsableQuotes",
      "msg": "No ladder strike produced a usable implied volatility"
    },
    {
      "code": 6019,
      "name": "invalidTraderSlot",
      "msg": "Trader slot is empty or out of range"
    },
    {
      "code": 6020,
      "name": "bookFullOfTraders",
      "msg": "All trader slots are taken"
    },
    {
      "code": 6021,
      "name": "invalidOrder",
      "msg": "Order must have positive size and price"
    },
    {
      "code": 6022,
      "name": "priceOutsideBand",
      "msg": "Order price is too far from FEAR30"
    },
    {
      "code": 6023,
      "name": "reduceOnly",
      "msg": "FEAR30 is stale: only reduce-only IOC orders are allowed"
    },
    {
      "code": 6024,
      "name": "indexStale",
      "msg": "FEAR30 is stale"
    },
    {
      "code": 6025,
      "name": "insufficientMargin",
      "msg": "Not enough margin"
    },
    {
      "code": 6026,
      "name": "positionTooLarge",
      "msg": "Position would exceed the per-trader cap"
    },
    {
      "code": 6027,
      "name": "openInterestCap",
      "msg": "Open interest would exceed what the FEAR30 ladders can safely back"
    },
    {
      "code": 6028,
      "name": "bookFull",
      "msg": "No free order slot on this side of the book"
    },
    {
      "code": 6029,
      "name": "orderNotFound",
      "msg": "Order not found"
    },
    {
      "code": 6030,
      "name": "notLiquidatable",
      "msg": "Account is above maintenance margin"
    },
    {
      "code": 6031,
      "name": "withdrawTooLarge",
      "msg": "Amount exceeds free collateral"
    },
    {
      "code": 6032,
      "name": "mathOverflow",
      "msg": "Arithmetic overflow"
    },
    {
      "code": 6033,
      "name": "invalidRiskParams",
      "msg": "Invalid risk parameters"
    },
    {
      "code": 6034,
      "name": "noPosition",
      "msg": "No open position"
    },
    {
      "code": 6035,
      "name": "invalidTrigger",
      "msg": "Take-profit must be past the index in your favour, stop-loss against it"
    },
    {
      "code": 6036,
      "name": "notTriggered",
      "msg": "Neither take-profit nor stop-loss has been reached"
    },
    {
      "code": 6037,
      "name": "noLiquidity",
      "msg": "Nothing on the book within the trigger slippage"
    },
    {
      "code": 6038,
      "name": "vaultShort",
      "msg": "The vault holds less than it owes; fees stay put until it is whole"
    },
    {
      "code": 6039,
      "name": "seatInUse",
      "msg": "This seat is in use (position, orders, or over $10 with a fill in the last 7 days); only its owner can close it"
    },
    {
      "code": 6040,
      "name": "orderTooSmall",
      "msg": "Limit orders that don't fill right away need at least 100 contracts"
    },
    {
      "code": 6041,
      "name": "riskChangeNotReady",
      "msg": "No queued risk change is ready to apply yet"
    },
    {
      "code": 6042,
      "name": "notUpgradeAuthority",
      "msg": "Only the program's upgrade authority can initialize the config"
    }
  ],
  "types": [
    {
      "name": "config",
      "docs": [
        "Global settings. One per deployment."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "collateralMint",
            "docs": [
              "Collateral for ladder markets (USDC on mainnet)."
            ],
            "type": "pubkey"
          },
          {
            "name": "priceFeedId",
            "docs": [
              "Pyth feed id the ladders settle on (SOL/USD)."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "ladderCount",
            "type": "u32"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "walletBump",
            "docs": [
              "Bump of the data-less, system-owned wallet PDA that is the `authority`",
              "of every ladder market. Only this program can sign for it, so only",
              "`resolve_ladder_market` can ever resolve those markets."
            ],
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "fearIndex",
      "docs": [
        "The FEAR30 index: SOL 30-day implied volatility, in basis points of",
        "annualised vol (8_000 = 80%). Updated by anyone via `update_index`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "fear30Bps",
            "docs": [
              "Latest reading."
            ],
            "type": "u32"
          },
          {
            "name": "fear30EmaBps",
            "docs": [
              "Time-weighted EMA (15 min half-life): what funding and liquidation use."
            ],
            "type": "u32"
          },
          {
            "name": "spotMicro",
            "type": "u64"
          },
          {
            "name": "updatedTs",
            "type": "i64"
          },
          {
            "name": "ladderIds",
            "type": {
              "array": [
                "u32",
                2
              ]
            }
          },
          {
            "name": "ladderVolBps",
            "type": {
              "array": [
                "u32",
                2
              ]
            }
          },
          {
            "name": "laddersUsed",
            "type": "u8"
          },
          {
            "name": "strikesUsed",
            "type": "u8"
          },
          {
            "name": "updateCount",
            "type": "u64"
          },
          {
            "name": "depthMicro",
            "docs": [
              "Total value of the pools that fed the reading (micro-USDC). Caps perp open interest."
            ],
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "ladder",
      "docs": [
        "A set of \"SOL below $K at time T\" pm-AMM markets sharing one expiry.",
        "Together their prices trace the market's implied distribution of SOL at T,",
        "which is what the FEAR30 volatility index is read from."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "id",
            "type": "u32"
          },
          {
            "name": "expiryTs",
            "type": "i64"
          },
          {
            "name": "strikeCount",
            "type": "u8"
          },
          {
            "name": "strikes",
            "docs": [
              "Strikes in micro-USD (1 USD = 1_000_000), ascending."
            ],
            "type": {
              "array": [
                "u64",
                8
              ]
            }
          },
          {
            "name": "markets",
            "docs": [
              "pm-AMM market per strike; default pubkey until created."
            ],
            "type": {
              "array": [
                "pubkey",
                8
              ]
            }
          },
          {
            "name": "createdMask",
            "type": "u8"
          },
          {
            "name": "resolvedMask",
            "type": "u8"
          },
          {
            "name": "settled",
            "docs": [
              "Set once by the first successful resolve; every strike settles on the",
              "same price so the ladder can never be internally inconsistent."
            ],
            "type": "bool"
          },
          {
            "name": "settlePrice",
            "type": "u64"
          },
          {
            "name": "settlePublishTime",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "order",
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "id",
            "docs": [
              "Monotonic; lower id = earlier = higher time priority. 0 = empty slot."
            ],
            "type": "u64"
          },
          {
            "name": "qty",
            "type": "u64"
          },
          {
            "name": "priceBps",
            "type": "u32"
          },
          {
            "name": "trader",
            "type": "u16"
          },
          {
            "name": "pad",
            "type": {
              "array": [
                "u8",
                2
              ]
            }
          }
        ]
      }
    },
    {
      "name": "orderSide",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "bid"
          },
          {
            "name": "ask"
          }
        ]
      }
    },
    {
      "name": "pendingRisk",
      "docs": [
        "A queued `set_risk_params` change, applicable by anyone once `effective_ts` passes."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "maxPosition",
            "type": "u64"
          },
          {
            "name": "maxOpenInterest",
            "type": "u64"
          },
          {
            "name": "effectiveTs",
            "type": "i64"
          },
          {
            "name": "imBps",
            "type": "u32"
          },
          {
            "name": "mmBps",
            "type": "u32"
          },
          {
            "name": "takerFeeBps",
            "type": "u32"
          },
          {
            "name": "liqFeeBps",
            "type": "u32"
          },
          {
            "name": "oiDepthBps",
            "type": "u32"
          },
          {
            "name": "active",
            "docs": [
              "1 when a change is queued."
            ],
            "type": "u32"
          }
        ]
      }
    },
    {
      "name": "perp",
      "docs": [
        "The FEAR30 perpetual: risk params, all trader slots and the order book in",
        "one account, so every fill settles both sides atomically with no extra",
        "accounts."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "collateralMint",
            "type": "pubkey"
          },
          {
            "name": "vault",
            "type": "pubkey"
          },
          {
            "name": "nextOrderId",
            "type": "u64"
          },
          {
            "name": "cumFunding",
            "docs": [
              "Cumulative funding per long contract, pico-USDC. Rises when longs pay."
            ],
            "type": "i64"
          },
          {
            "name": "lastFundingTs",
            "type": "i64"
          },
          {
            "name": "openInterest",
            "docs": [
              "Σ long contracts."
            ],
            "type": "u64"
          },
          {
            "name": "insurance",
            "docs": [
              "Insurance fund balance (micro-USDC, held in the vault)."
            ],
            "type": "i64"
          },
          {
            "name": "protocolFees",
            "docs": [
              "Protocol revenue (micro-USDC, held in the vault)."
            ],
            "type": "i64"
          },
          {
            "name": "badDebt",
            "docs": [
              "Losses that exceeded the insurance fund. Reported, never hidden."
            ],
            "type": "i64"
          },
          {
            "name": "maxPosition",
            "docs": [
              "Per-trader cap, contracts."
            ],
            "type": "u64"
          },
          {
            "name": "maxOpenInterest",
            "docs": [
              "Hard cap on open interest, contracts (the depth-based cap can be lower)."
            ],
            "type": "u64"
          },
          {
            "name": "lastTradeBps",
            "type": "u32"
          },
          {
            "name": "imBps",
            "docs": [
              "Initial margin (3333 = 3x max leverage)."
            ],
            "type": "u32"
          },
          {
            "name": "mmBps",
            "docs": [
              "Maintenance margin."
            ],
            "type": "u32"
          },
          {
            "name": "takerFeeBps",
            "type": "u32"
          },
          {
            "name": "liqFeeBps",
            "type": "u32"
          },
          {
            "name": "oiDepthBps",
            "docs": [
              "Long OI notional may be at most this share of FEAR30 ladder pool depth."
            ],
            "type": "u32"
          },
          {
            "name": "traderCount",
            "type": "u16"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          },
          {
            "name": "pad",
            "type": {
              "array": [
                "u8",
                4
              ]
            }
          },
          {
            "name": "pendingRisk",
            "type": {
              "defined": {
                "name": "pendingRisk"
              }
            }
          },
          {
            "name": "traders",
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "trader"
                  }
                },
                48
              ]
            }
          },
          {
            "name": "bids",
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "order"
                  }
                },
                32
              ]
            }
          },
          {
            "name": "asks",
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "order"
                  }
                },
                32
              ]
            }
          }
        ]
      }
    },
    {
      "name": "riskParams",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "imBps",
            "type": "u32"
          },
          {
            "name": "mmBps",
            "type": "u32"
          },
          {
            "name": "takerFeeBps",
            "type": "u32"
          },
          {
            "name": "liqFeeBps",
            "type": "u32"
          },
          {
            "name": "oiDepthBps",
            "type": "u32"
          },
          {
            "name": "maxPosition",
            "type": "u64"
          },
          {
            "name": "maxOpenInterest",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "trader",
      "docs": [
        "One trader's isolated-margin account inside the book."
      ],
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "collateral",
            "docs": [
              "Deposited USDC plus realised PnL, fees and funding (micro-USDC). Can go",
              "negative only transiently inside a liquidation."
            ],
            "type": "i64"
          },
          {
            "name": "position",
            "docs": [
              "Contracts; positive = long FEAR30."
            ],
            "type": "i64"
          },
          {
            "name": "quote",
            "docs": [
              "−Σ(signed qty × price × LOT) of open trades (micro-USDC). Folded into",
              "collateral whenever the position returns to zero."
            ],
            "type": "i64"
          },
          {
            "name": "fundingSnapshot",
            "docs": [
              "`Perp::cum_funding` when this trader last settled funding."
            ],
            "type": "i64"
          },
          {
            "name": "openBids",
            "type": "u64"
          },
          {
            "name": "openAsks",
            "type": "u64"
          },
          {
            "name": "tpBps",
            "docs": [
              "Take-profit level on the FEAR30 EMA (bps); 0 = off. Cleared when the position closes or flips."
            ],
            "type": "u32"
          },
          {
            "name": "slBps",
            "docs": [
              "Stop-loss level on the FEAR30 EMA (bps); 0 = off."
            ],
            "type": "u32"
          },
          {
            "name": "lastActiveTs",
            "docs": [
              "Registration or last fill (unix seconds). Flat seats idle for `SEAT_IDLE_SECS` can be freed."
            ],
            "type": "i64"
          }
        ]
      }
    }
  ],
  "constants": [
    {
      "name": "configSeed",
      "type": "bytes",
      "value": "[99, 111, 110, 102, 105, 103]"
    },
    {
      "name": "indexSeed",
      "type": "bytes",
      "value": "[105, 110, 100, 101, 120]"
    },
    {
      "name": "ladderSeed",
      "type": "bytes",
      "value": "[108, 97, 100, 100, 101, 114]"
    },
    {
      "name": "perpSeed",
      "type": "bytes",
      "value": "[112, 101, 114, 112]"
    },
    {
      "name": "perpVaultSeed",
      "type": "bytes",
      "value": "[112, 101, 114, 112, 95, 118, 97, 117, 108, 116]"
    },
    {
      "name": "walletSeed",
      "type": "bytes",
      "value": "[119, 97, 108, 108, 101, 116]"
    }
  ]
};

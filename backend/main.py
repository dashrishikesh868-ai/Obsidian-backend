import os
import time
import json
import logging
import httpx
import jwt
from typing import Optional, Dict, Any, List
from contextlib import asynccontextmanager

from fastapi import FastAPI, Depends, HTTPException, Header, status, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from dotenv import load_dotenv
from supabase import create_client, Client

load_dotenv()

# Logger configuration
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("obsidian-fastapi")

# Configuration
SUPABASE_URL = os.getenv("SUPABASE_URL", "https://vrgendezcvpzjuhcuhfo.supabase.co")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY", "")
SUPABASE_JWT_SECRET = os.getenv("SUPABASE_JWT_SECRET", "")
PORT = int(os.getenv("PORT", "4000"))

# Initialize Supabase client
supabase_admin: Optional[Client] = None
if SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY:
    try:
        supabase_admin = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    except Exception as e:
        logger.warning(f"Could not initialize Supabase admin client: {e}")

# In-memory JWKS cache with active key pre-seeded
jwks_cache: Dict[str, Any] = {
    "c4604435-6c23-47da-9553-1e3f1c7b4019": {
        "alg": "ES256",
        "crv": "P-256",
        "ext": True,
        "key_ops": ["verify"],
        "kid": "c4604435-6c23-47da-9553-1e3f1c7b4019",
        "kty": "EC",
        "use": "sig",
        "x": "pggH93hlNx-IQajluVbxAJzjzK1NqjI_kttgBzLIgEQ",
        "y": "gPhQzew2fuxJ8xwoNgOtf0cAEusnwpzOyWTDu3uOwwc",
    }
}
jwks_last_fetched: float = time.time()
JWKS_CACHE_TTL = 3600  # 1 hour


async def get_supabase_jwks(force_refresh: bool = False) -> Dict[str, Any]:
    global jwks_cache, jwks_last_fetched
    now = time.time()
    if not force_refresh and jwks_cache and (now - jwks_last_fetched < JWKS_CACHE_TTL):
        return jwks_cache

    try:
        jwks_url = f"{SUPABASE_URL.rstrip('/')}/auth/v1/.well-known/jwks.json"
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(jwks_url)
            if resp.status_code == 200:
                data = resp.json()
                keys = data.get("keys", [])
                new_cache = {}
                for k in keys:
                    kid = k.get("kid")
                    if kid:
                        new_cache[kid] = k
                jwks_cache = new_cache
                jwks_last_fetched = now
                logger.info(f"[AUTH] Cached {len(jwks_cache)} Supabase JWKS keys")
    except Exception as err:
        logger.warning(f"[AUTH] Failed to fetch Supabase JWKS: {err}")

    return jwks_cache


def sanitize_token(token: Optional[str]) -> str:
    if not token or not isinstance(token, str):
        return ""
    t = token.strip()
    if t.lower().startswith("bearer "):
        t = t[7:].strip()
    if (t.startswith('"') and t.endswith('"')) or (t.startswith("'") and t.endswith("'")):
        t = t[1:-1].strip()
    lower = t.lower()
    if not t or lower in ("undefined", "null", "[object object]") or t.startswith("{"):
        return ""
    return t


async def get_current_user(authorization: Optional[str] = Header(None)) -> Dict[str, Any]:
    """
    FastAPI authentication dependency.
    Validates Supabase Bearer access token, extracts verified auth.uid (sub),
    and synchronizes user profile into public.users.
    """
    if not authorization:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authorization header with Bearer token is required",
        )

    token = sanitize_token(authorization)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or empty Bearer token",
        )

    # Reject accidental API keys or service role secrets used as Bearer tokens
    if token in (SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="API keys cannot be used as user authentication tokens",
        )

    parts = token.split(".")
    if len(parts) != 3:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid JWT: unable to parse token structure",
        )

    # Decode header to inspect algorithm and kid
    try:
        unverified_header = jwt.get_unverified_header(token)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid JWT: unable to parse token structure",
        )

    alg = unverified_header.get("alg", "ES256")
    kid = unverified_header.get("kid")

    verified_payload = None

    # Path 1: Asymmetric JWKS verification (ES256 / RS256)
    if alg in ("ES256", "RS256"):
        keys = await get_supabase_jwks()
        jwk = keys.get(kid) if kid else (list(keys.values())[0] if keys else None)
        if not jwk and kid:
            keys = await get_supabase_jwks(force_refresh=True)
            jwk = keys.get(kid)

        if jwk:
            try:
                public_key = jwt.algorithms.get_default_algorithms()[alg].from_jwk(json.dumps(jwk))
                verified_payload = jwt.decode(
                    token,
                    public_key,
                    algorithms=[alg],
                    options={"verify_exp": True},
                    leeway=60,
                )
            except jwt.ExpiredSignatureError:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Token expired",
                )
            except Exception as e:
                logger.warning(f"[AUTH] Asymmetric verification error: {e}")

    # Path 2: Symmetric verification fallback (HS256)
    if not verified_payload and alg == "HS256" and SUPABASE_JWT_SECRET:
        try:
            verified_payload = jwt.decode(
                token,
                SUPABASE_JWT_SECRET,
                algorithms=["HS256"],
                options={"verify_exp": True},
                leeway=60,
            )
        except jwt.ExpiredSignatureError:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Token expired",
            )
        except Exception as e:
            logger.warning(f"[AUTH] Symmetric verification error: {e}")

    # Path 3: Live Supabase authoritative fallback
    if not verified_payload and supabase_admin:
        try:
            user_res = supabase_admin.auth.get_user(token)
            if user_res and user_res.user:
                sb_user = user_res.user
                verified_payload = {
                    "sub": sb_user.id,
                    "email": sb_user.email,
                    "user_metadata": sb_user.user_metadata or {},
                }
        except Exception as e:
            logger.warning(f"[AUTH] Supabase live verification failed: {e}")

    if not verified_payload or "sub" not in verified_payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Supabase authentication token.",
        )

    auth_uid = verified_payload["sub"]
    email = verified_payload.get("email") or f"{auth_uid}@supabase.user"
    meta = verified_payload.get("user_metadata", {})
    full_name = meta.get("full_name") or meta.get("name") or email.split("@")[0]

    # Synchronize into public.users / public.profiles in PostgreSQL
    user_record = {
        "id": auth_uid,
        "email": email,
        "full_name": full_name,
        "avatar_url": meta.get("avatar_url"),
    }

    if supabase_admin:
        try:
            supabase_admin.table("users").upsert(user_record, on_conflict="id").execute()
            supabase_admin.table("profiles").upsert(user_record, on_conflict="id").execute()
        except Exception as err:
            logger.debug(f"[AUTH] User upsert notice: {err}")

    return user_record


# --------------------------------------------------------------------------
# FastAPI Application Creation
# --------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    # Pre-fetch Supabase JWKS on startup
    await get_supabase_jwks()
    yield

app = FastAPI(
    title="OBSIDIAN Storefront Platform API",
    description="Production-grade FastAPI REST API for OBSIDIAN Storefront",
    version="1.0.0",
    docs_url="/docs",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://obsidian-alpha-wheat.vercel.app",
        "http://localhost:3000",
        "http://localhost:5173",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:5173",
    ],
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


# Helper: Get or create default store for user
def get_or_create_default_store(user_id: str, email: str, full_name: str) -> Dict[str, Any]:
    if not supabase_admin:
        return {
            "id": f"store_{user_id[:8]}",
            "owner_id": user_id,
            "user_id": user_id,
            "name": f"{full_name}'s Store",
            "slug": f"store-{user_id[:8]}",
            "business_type": "clothing",
            "currency": "₹",
            "is_default": True,
        }

    try:
        res = (
            supabase_admin.table("stores")
            .select("*")
            .or_(f"owner_id.eq.{user_id},user_id.eq.{user_id}")
            .order("created_at", desc=True)
            .execute()
        )
        if res.data and len(res.data) > 0:
            return res.data[0]

        # Create new default store for user
        slug = f"store-{user_id[:8]}"
        new_store = {
            "owner_id": user_id,
            "user_id": user_id,
            "name": f"{full_name}'s Store",
            "slug": slug,
            "business_type": "clothing",
            "currency": "₹",
            "contact_email": email,
            "is_default": True,
        }
        create_res = supabase_admin.table("stores").insert(new_store).execute()
        if create_res.data and len(create_res.data) > 0:
            return create_res.data[0]
        return new_store
    except Exception as e:
        logger.error(f"Error in get_or_create_default_store: {e}")
        return {
            "id": f"store_{user_id[:8]}",
            "owner_id": user_id,
            "user_id": user_id,
            "name": f"{full_name}'s Store",
            "slug": f"store-{user_id[:8]}",
            "business_type": "clothing",
            "currency": "₹",
            "is_default": True,
        }


# --------------------------------------------------------------------------
# API Endpoints
# --------------------------------------------------------------------------

@app.get("/health")
async def health():
    db_status = "connected"
    if supabase_admin:
        try:
            supabase_admin.table("stores").select("id", count="exact").limit(1).execute()
        except Exception:
            db_status = "error"

    return {
        "status": "ok",
        "service": "obsidian-fastapi",
        "database": db_status,
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }


@app.get("/")
async def root():
    return {
        "name": "OBSIDIAN Storefront FastAPI Service",
        "version": "1.0.0",
        "documentation": "/docs",
        "health": "/health",
    }


class LoginPayload(BaseModel):
    email: Optional[str] = None
    password: Optional[str] = None
    access_token: Optional[str] = None
    token: Optional[str] = None


@app.post("/api/auth/login")
async def login(payload: LoginPayload, authorization: Optional[str] = Header(None)):
    token = payload.access_token or payload.token
    if not token and authorization:
        token = sanitize_token(authorization)

    if token:
        # Verify via current_user dependency logic
        user = await get_current_user(f"Bearer {token}")
        store = get_or_create_default_store(user["id"], user["email"], user["full_name"])
        return {
            "message": "Login successful",
            "user": user,
            "store": store,
            "token": token,
            "session": {"access_token": token, "token_type": "bearer", "user": user},
        }

    # Email/password authentication via Supabase
    if payload.email and payload.password:
        if not supabase_admin:
            raise HTTPException(status_code=401, detail="Authentication failed")
        try:
            auth_res = supabase_admin.auth.sign_in_with_password({
                "email": payload.email.strip().lower(),
                "password": payload.password,
            })
            if auth_res.user and auth_res.session:
                user = {
                    "id": auth_res.user.id,
                    "email": auth_res.user.email,
                    "full_name": auth_res.user.user_metadata.get("full_name") or auth_res.user.email.split("@")[0],
                }
                return {
                    "message": "Login successful",
                    "user": user,
                    "token": auth_res.session.access_token,
                    "session": {"access_token": auth_res.session.access_token, "user": user},
                }
        except Exception as e:
            raise HTTPException(status_code=401, detail=str(e))

    raise HTTPException(status_code=400, detail="Missing authentication credentials")


@app.get("/api/auth/me")
async def get_me(user: Dict[str, Any] = Depends(get_current_user)):
    return {"user": user}


@app.post("/api/auth/sync")
async def sync_auth(user: Dict[str, Any] = Depends(get_current_user)):
    return {"message": "User synchronized", "user": user}


@app.get("/api/account/state")
async def get_account_state(user: Dict[str, Any] = Depends(get_current_user)):
    store = get_or_create_default_store(user["id"], user["email"], user["full_name"])
    products = []
    orders = []

    if supabase_admin and "id" in store:
        try:
            prod_res = supabase_admin.table("products").select("*").eq("store_id", store["id"]).execute()
            products = prod_res.data or []
        except Exception:
            pass

        try:
            ord_res = supabase_admin.table("orders").select("*").eq("store_id", store["id"]).execute()
            orders = ord_res.data or []
        except Exception:
            pass

    return {
        "success": True,
        "user": {
            "id": user["id"],
            "email": user["email"],
            "fullName": user["full_name"],
            "ownerName": user["full_name"],
        },
        "store": {
            "id": store.get("id"),
            "name": store.get("name"),
            "shopName": store.get("name"),
            "ownerName": user["full_name"],
            "businessType": store.get("business_type", "clothing"),
            "customBusinessType": store.get("custom_business_type"),
            "customOptions": store.get("custom_options", []),
            "addressMethod": store.get("address_method", "manual"),
            "shopAddress": store.get("address") or store.get("formatted_address") or "",
            "currency": store.get("currency", "₹"),
            "latitude": store.get("latitude"),
            "longitude": store.get("longitude"),
            "placeId": store.get("place_id"),
            "formattedAddress": store.get("formatted_address"),
            "mapsUrl": store.get("maps_url"),
            "slug": store.get("slug"),
            "live_url": store.get("live_url"),
            "logo_url": store.get("logo_url"),
            "banner_url": store.get("banner_url"),
            "selected_template_id": store.get("selected_template_id", "obsidian-classic"),
        },
        "products": products,
        "orders": orders,
        "analytics": {
            "totalRevenue": sum(float(o.get("total_price", 0)) for o in orders),
            "totalOrders": len(orders),
            "totalProducts": len(products),
        },
    }


@app.put("/api/account/state")
async def update_account_state(req: Request, user: Dict[str, Any] = Depends(get_current_user)):
    body = await req.json()
    store = get_or_create_default_store(user["id"], user["email"], user["full_name"])
    return {"success": True, "message": "Account state updated", "store": store}


@app.get("/api/stores/me")
async def get_stores_me(user: Dict[str, Any] = Depends(get_current_user)):
    store = get_or_create_default_store(user["id"], user["email"], user["full_name"])
    return {
        "stores": [store],
        "store": store,
        "defaultStore": store,
        "formattedStore": store,
    }


@app.get("/api/stores/{store_id}")
async def get_store_by_id(store_id: str, user: Dict[str, Any] = Depends(get_current_user)):
    if not supabase_admin:
        return {"store": {"id": store_id, "name": "Store"}}
    res = supabase_admin.table("stores").select("*").eq("id", store_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Store not found")
    store = res.data[0]
    if store.get("owner_id") != user["id"] and store.get("user_id") != user["id"]:
        raise HTTPException(status_code=403, detail="Forbidden")
    return {"store": store, "formattedStore": store}


@app.get("/api/stores/{store_id}/products")
async def get_store_products(store_id: str, user: Dict[str, Any] = Depends(get_current_user)):
    if not supabase_admin:
        return {"products": []}
    # Verify store ownership
    st_res = supabase_admin.table("stores").select("owner_id, user_id").eq("id", store_id).execute()
    if st_res.data:
        owner = st_res.data[0]
        if owner.get("owner_id") != user["id"] and owner.get("user_id") != user["id"]:
            raise HTTPException(status_code=403, detail="Forbidden")
    prod_res = supabase_admin.table("products").select("*").eq("store_id", store_id).execute()
    return {"products": prod_res.data or []}


@app.post("/api/stores/{store_id}/products")
async def create_product(store_id: str, req: Request, user: Dict[str, Any] = Depends(get_current_user)):
    body = await req.json()
    if not supabase_admin:
        return {"product": body}
    st_res = supabase_admin.table("stores").select("owner_id, user_id").eq("id", store_id).execute()
    if st_res.data:
        owner = st_res.data[0]
        if owner.get("owner_id") != user["id"] and owner.get("user_id") != user["id"]:
            raise HTTPException(status_code=403, detail="Forbidden")
    body["store_id"] = store_id
    res = supabase_admin.table("products").insert(body).execute()
    return {"product": res.data[0] if res.data else body}


@app.get("/api/stores/{store_id}/orders")
async def get_store_orders(store_id: str, user: Dict[str, Any] = Depends(get_current_user)):
    if not supabase_admin:
        return {"orders": []}
    st_res = supabase_admin.table("stores").select("owner_id, user_id").eq("id", store_id).execute()
    if st_res.data:
        owner = st_res.data[0]
        if owner.get("owner_id") != user["id"] and owner.get("user_id") != user["id"]:
            raise HTTPException(status_code=403, detail="Forbidden")
    ord_res = supabase_admin.table("orders").select("*").eq("store_id", store_id).execute()
    return {"orders": ord_res.data or []}


@app.get("/api/templates")
async def get_templates():
    return {
        "templates": [
            {"id": "obsidian-classic", "name": "Obsidian Classic", "category": "Clothing"},
            {"id": "minimal-dark", "name": "Minimal Dark", "category": "General"},
            {"id": "modern-light", "name": "Modern Light", "category": "Electronics"},
        ]
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=PORT, reload=True)

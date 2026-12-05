-- Fix DELETE trigger semantics for admin_users.
-- A BEFORE DELETE trigger must return OLD to allow the row deletion.
-- Returning NEW (NULL for DELETE) silently cancels every deletion.
CREATE OR REPLACE FUNCTION public.protect_root_super_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.auth_user_id = 'a0786ba7-1701-46d9-a47f-75e4f978ec3b'::uuid
       OR OLD.email = 'rivo.city1@gmail.com' THEN
      RAISE EXCEPTION 'Root Super Admin cannot be deleted';
    END IF;

    RETURN OLD;
  END IF;

  IF OLD.auth_user_id = 'a0786ba7-1701-46d9-a47f-75e4f978ec3b'::uuid
     OR OLD.email = 'rivo.city1@gmail.com' THEN
    IF NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Root Super Admin identity and role are protected';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

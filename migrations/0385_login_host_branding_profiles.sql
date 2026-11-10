-- Initialize each login host from the neutral KeeCo brand. Never copy another
-- host's customized legal details, support contacts, copy, or assets.
CREATE FUNCTION initialize_login_host_branding(target_host_id text)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO platform_branding_profiles (
    host_id, company_name, company_short_name, product_name, product_short_name,
    login_card_subtitle, login_story_lines, admin_title, app_title, theme_color, copyright_text
  ) VALUES (
    target_host_id, 'KeeCo', 'KeeCo', 'KeeCo', 'KeeCo', '使用你的账号继续',
    '["每一程，都从一束微光启航","我们循光相遇，在彼此眼中认出方向","从一句回应开始，到一路并肩守望","智能记住每次选择，也听见未说的愿望","散落的经验，在一次次同行中汇成回响","一个人的灵感，渐渐点亮众人的星芒","记忆开始沉淀，智慧由此生长","我们一步步向前，终将抵达更远的地方","当今天终于成为曾经向往的模样","新的故事，又从下一束微光启航"]'::jsonb,
    'KeeCo 管理台', 'KeeCo', '#3264D6', '© 2026 KeeCo'
  ) ON CONFLICT (host_id) DO NOTHING;
$$;

CREATE FUNCTION initialize_inserted_login_host_branding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM initialize_login_host_branding(NEW.id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER login_host_initialize_branding
AFTER INSERT ON platform_login_hosts
FOR EACH ROW EXECUTE FUNCTION initialize_inserted_login_host_branding();

SELECT initialize_login_host_branding(h.id)
FROM platform_login_hosts h
WHERE NOT EXISTS (SELECT 1 FROM platform_branding_profiles p WHERE p.host_id = h.id);

-- Leave historical hostnames and their references intact while preventing a
-- later write from moving an existing login origin, branding, and OAuth secrets.
CREATE FUNCTION prevent_login_host_rename() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Login hostnames are immutable' USING ERRCODE='23514';
END;
$$;

CREATE TRIGGER login_host_prevent_rename
BEFORE UPDATE OF hostname ON platform_login_hosts FOR EACH ROW
WHEN (OLD.hostname IS DISTINCT FROM NEW.hostname)
EXECUTE FUNCTION prevent_login_host_rename();

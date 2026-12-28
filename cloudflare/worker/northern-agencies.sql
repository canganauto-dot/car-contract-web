-- Apply once before enabling the two registers. Keep all other document
-- permissions and any later choice to disable the register intact.
UPDATE contract_private__branch_document_defaults
   SET rules=json_set(rules,'$.agencies',json('true')),version=version+1
 WHERE version=3 AND json_extract(rules,'$.agencies')=0
   AND branch_id IN (
     SELECT b.id FROM app__branches b JOIN app__companies c ON c.id=b.company_id
      WHERE c.code='bakheet' AND c.active AND b.active
        AND b.code IN ('أربيل','السليمانية','دهوك')
   );

-- Store the approved contact in the authenticated company profile only.
-- The template editor may override it for each company independently.
WITH agent AS (
  SELECT e.display_name name, p.phone phone
    FROM contract_private__handles h JOIN app__employees e ON e.id=h.employee
    JOIN cf_employee_profiles p ON p.employee=e.id
    JOIN app__company_memberships m ON m.employee_id=e.id
    JOIN app__companies c ON m.company_id=c.id
   WHERE h.username='aik' AND c.code='bakheet_auto' AND m.active AND e.active
     AND m.department='agent' AND length(trim(p.phone))>0
)
UPDATE app__companies
   SET brand_profile=json_set(brand_profile,'$.transferContacts.transferSulName',(SELECT name FROM agent),
                                         '$.transferContacts.transferSulPhone',(SELECT phone FROM agent))
 WHERE active AND code='bakheet_auto' AND EXISTS(SELECT 1 FROM agent)
   AND json_type(brand_profile,'$.transferContacts.transferSulName') IS NULL
   AND json_type(brand_profile,'$.transferContacts.transferSulPhone') IS NULL;

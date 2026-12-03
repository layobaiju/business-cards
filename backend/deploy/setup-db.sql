-- Run once as the postgres superuser:  sudo -u postgres psql -f deploy/setup-db.sql
-- Creates a dedicated role and database used only by this app. Change the password first!
CREATE ROLE cards_api LOGIN PASSWORD 'CHANGE_ME';
CREATE DATABASE business_cards OWNER cards_api;

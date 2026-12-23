package config

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"

	"gopkg.in/yaml.v3"
)

// Config holds all application configuration
type Config struct {
	Database struct {
		Path string `yaml:"path"`
	} `yaml:"database"`
	Server struct {
		Port int `yaml:"port"`
	} `yaml:"server"`
	Admin struct {
		Username string `yaml:"username"`
		Password string `yaml:"password"`
	} `yaml:"admin"`
	Discord struct {
		BotToken        string `yaml:"bot_token"`
		GuildID         string `yaml:"guild_id"`
		NotifyChannelID string `yaml:"notify_channel_id"`
		Panel           struct {
			Title        string `yaml:"title"`
			Description  string `yaml:"description"`
			ButtonLabel  string `yaml:"button_label"`
			Color        string `yaml:"color"`
			Footer       string `yaml:"footer"`
			ImageURL     string `yaml:"image_url"`
			ThumbnailURL string `yaml:"thumbnail_url"`
		} `yaml:"panel"`
	} `yaml:"discord"`
}

// DefaultConfig returns a new Config with default values
func DefaultConfig() *Config {
	cfg := &Config{}

	// Set default database path in the current directory
	cfg.Database.Path = "applications.db"

	// Default server port
	cfg.Server.Port = 5099

	// Default root admin account (should be changed in production)
	cfg.Admin.Username = "admin"
	cfg.Admin.Password = "admin123"

	// Default Discord application panel content
	cfg.Discord.Panel.Title = "Apply to join TYSMP"
	cfg.Discord.Panel.Description = "Click the button below to start your application. I'll ask you the questions in a DM."
	cfg.Discord.Panel.ButtonLabel = "Start Application"
	cfg.Discord.Panel.Color = "#2563EB"

	return cfg
}

// LoadConfig loads the configuration from a YAML file. If the file does not
// exist it is created with the default values. If it exists, any missing keys
// are added with their default values while existing values and comments are
// preserved.
func LoadConfig(configPath string) (*Config, error) {
	cfg := DefaultConfig()

	data, err := os.ReadFile(configPath)
	if err != nil {
		if !os.IsNotExist(err) {
			return nil, fmt.Errorf("error reading config file: %w", err)
		}

		// Spawn the config file with defaults when it doesn't exist yet.
		if err := writeDefaultConfig(configPath, cfg); err != nil {
			return nil, fmt.Errorf("error writing config file: %w", err)
		}
		return cfg, nil
	}

	// Parse the existing file into a YAML node tree so comments and formatting
	// are retained when adding missing fields.
	var doc yaml.Node
	if err := yaml.Unmarshal(data, &doc); err != nil {
		return nil, fmt.Errorf("error parsing config file: %w", err)
	}

	// Add any fields that are completely absent from the file, using defaults.
	changed, err := mergeDefaults(&doc, cfg)
	if err != nil {
		return nil, fmt.Errorf("error merging config defaults: %w", err)
	}
	if changed {
		var buf bytes.Buffer
		enc := yaml.NewEncoder(&buf)
		enc.SetIndent(2)
		if err := enc.Encode(&doc); err != nil {
			return nil, fmt.Errorf("error encoding config file: %w", err)
		}
		if err := enc.Close(); err != nil {
			return nil, fmt.Errorf("error encoding config file: %w", err)
		}
		if err := os.WriteFile(configPath, buf.Bytes(), 0644); err != nil {
			return nil, fmt.Errorf("error writing config file: %w", err)
		}
	}

	// Parse YAML into config struct (on top of defaults).
	if err := yaml.Unmarshal(data, cfg); err != nil {
		return nil, fmt.Errorf("error parsing config file: %w", err)
	}

	return cfg, nil
}

// writeDefaultConfig creates a new config file from the default values.
func writeDefaultConfig(configPath string, cfg *Config) error {
	if dir := filepath.Dir(configPath); dir != "." && dir != "" {
		if err := os.MkdirAll(dir, 0755); err != nil {
			return err
		}
	}
	data, err := yaml.Marshal(cfg)
	if err != nil {
		return err
	}
	return os.WriteFile(configPath, data, 0644)
}

// mergeDefaults adds missing mapping keys from the default config to doc.
// It reports whether the document was modified.
func mergeDefaults(doc *yaml.Node, cfg *Config) (bool, error) {
	defaultData, err := yaml.Marshal(cfg)
	if err != nil {
		return false, err
	}
	var defaultDoc yaml.Node
	if err := yaml.Unmarshal(defaultData, &defaultDoc); err != nil {
		return false, err
	}

	if len(defaultDoc.Content) == 0 {
		return false, nil
	}
	defaultRoot := defaultDoc.Content[0]

	// Handle empty or non-mapping documents by replacing them with defaults.
	if len(doc.Content) == 0 || doc.Content[0].Kind != yaml.MappingNode {
		doc.Content = []*yaml.Node{defaultRoot}
		return true, nil
	}

	changed := false
	mergeMapping(doc.Content[0], defaultRoot, &changed)
	return changed, nil
}

func mergeMapping(dst, src *yaml.Node, changed *bool) {
	if dst.Kind != yaml.MappingNode || src.Kind != yaml.MappingNode {
		return
	}

	for i := 0; i+1 < len(src.Content); i += 2 {
		srcKey := src.Content[i]
		srcVal := src.Content[i+1]

		var dstVal *yaml.Node
		for j := 0; j+1 < len(dst.Content); j += 2 {
			if dst.Content[j].Value == srcKey.Value {
				dstVal = dst.Content[j+1]
				break
			}
		}

		if dstVal == nil {
			dst.Content = append(dst.Content, srcKey, srcVal)
			*changed = true
			continue
		}

		// Recurse into nested mappings so missing sub-fields are added too.
		if dstVal.Kind == yaml.MappingNode && srcVal.Kind == yaml.MappingNode {
			mergeMapping(dstVal, srcVal, changed)
		}
	}
}

// GetConfigPath returns the path to the config file
func GetConfigPath() string {
	// First try the current directory
	configPath := "config.yaml"
	if _, err := os.Stat(configPath); err == nil {
		return configPath
	}

	// Then try the user's home directory
	homeDir, err := os.UserHomeDir()
	if err == nil {
		configPath = filepath.Join(homeDir, ".tyforms", "config.yaml")
		if _, err := os.Stat(configPath); err == nil {
			return configPath
		}
	}

	// Return default path if no config file found
	return "config.yaml"
}
